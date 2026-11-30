import { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { validateTariffSlotsCoverage, type TariffSlot } from '@tdcharge/shared';
import { calculateTimeSlicedBill } from './time-slice-calculator.js';

const DEFAULT_SLOTS: TariffSlot[] = [
  { code: 'PV', label: '光伏绿电优惠', start: '10:00', end: '16:00', priceFen: 50 },
  { code: 'GRID', label: '市电常规时段', start: '16:00', end: '10:00', priceFen: 90 },
];

const ts = (isoWithTz: string) => new Date(isoWithTz).getTime();

describe('calculateTimeSlicedBill', () => {
  it('validates 24h tariff coverage cleanly', () => {
    expect(validateTariffSlotsCoverage(DEFAULT_SLOTS).ok).toBe(true);
    expect(
      validateTariffSlotsCoverage([
        { code: 'PV', label: '光伏', start: '10:00', end: '16:00', priceFen: 50 },
      ]).ok
    ).toBe(false);
  });

  it('handles zero kWh consumption with full refund', () => {
    const res = calculateTimeSlicedBill(
      ts('2026-12-01T10:00:00+08:00'),
      '100.000',
      ts('2026-12-01T10:05:00+08:00'),
      '100.000',
      [],
      DEFAULT_SLOTS,
      3000
    );
    expect(res.totalKwh).toBe('0.000');
    expect(res.actualAmountFen).toBe(0);
    expect(res.refundAmountFen).toBe(3000);
    expect(res.slices).toEqual([]);
  });

  it('slices accurately across 10:00 GRID -> PV boundary using minute snapshots (T3)', () => {
    const res = calculateTimeSlicedBill(
      ts('2026-12-01T09:30:00+08:00'),
      '100.000',
      ts('2026-12-01T11:30:00+08:00'),
      '112.000',
      [
        { tsMs: ts('2026-12-01T10:00:00+08:00'), kwhStr: '103.000' },
        { tsMs: ts('2026-12-01T11:00:00+08:00'), kwhStr: '109.000' },
      ],
      DEFAULT_SLOTS,
      3000
    );
    expect(res.totalKwh).toBe('12.000');
    expect(res.gridKwh).toBe('3.000');
    expect(res.pvKwh).toBe('9.000');
    // 3 * 90 + 9 * 50 = 270 + 450 = 720 fen
    expect(res.actualAmountFen).toBe(720);
    expect(res.refundAmountFen).toBe(2280);
  });

  it('interpolates cleanly across 16:00 PV -> GRID boundary when offline for 20 minutes (R4)', () => {
    // 15:50 -> 16:10 断网 20 分钟，共充 2.000 kWh，线性插值应各占 1.000 kWh
    const res = calculateTimeSlicedBill(
      ts('2026-12-01T15:50:00+08:00'),
      '200.000',
      ts('2026-12-01T16:10:00+08:00'),
      '202.000',
      [],
      DEFAULT_SLOTS,
      3000
    );
    expect(res.pvKwh).toBe('1.000');
    expect(res.gridKwh).toBe('1.000');
    expect(new Decimal(res.pvKwh).plus(res.gridKwh).toFixed(3)).toBe(res.totalKwh);
    // 1 * 50 + 1 * 90 = 140 fen
    expect(res.actualAmountFen).toBe(140);
    expect(res.refundAmountFen).toBe(2860);
  });

  it('preserves strict kWh identity across midnight and caps fee at prepayAmountFen', () => {
    const res = calculateTimeSlicedBill(
      ts('2026-12-01T23:00:00+08:00'),
      '500.000',
      ts('2026-12-02T11:00:00+08:00'),
      '540.333',
      [{ tsMs: ts('2026-12-02T09:50:00+08:00'), kwhStr: '536.111' }],
      DEFAULT_SLOTS,
      3000
    );
    const sliceSum = res.slices
      .reduce((acc, s) => acc.plus(s.kwh), new Decimal(0))
      .toFixed(3);
    expect(sliceSum).toBe('40.333');
    expect(res.totalKwh).toBe('40.333');
    // 超过 3000 分预付封顶保护
    expect(res.actualAmountFen).toBe(3000);
    expect(res.refundAmountFen).toBe(0);
  });
});
