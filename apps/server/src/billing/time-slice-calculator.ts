import { Decimal } from 'decimal.js';
import {
  BUSINESS_TIMEZONE_OFFSET_MS,
  parseHhmmToMinutes,
  type BillingSliceItem,
  type TariffSlot,
} from '@tdcharge/shared';

export interface RawMeterSnapshot {
  tsMs: number;
  kwhStr: string;
}

interface SnapshotPoint {
  tsMs: number;
  kwh: Decimal;
  source: 'START_ANCHOR' | 'MINUTE_TICK' | 'INTERPOLATED' | 'END_ANCHOR';
}

export interface TimeSlicedBillResult {
  totalKwh: string;
  pvKwh: string;
  gridKwh: string;
  actualAmountFen: number;
  refundAmountFen: number;
  slices: BillingSliceItem[];
}

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;

/** 将任意 UTC 毫秒时间戳转换为业务时区（默认 UTC+8）下的当日分钟数 [0, 1439] */
export function getMinuteOfDayInTz(
  tsMs: number,
  tzOffsetMs: number = BUSINESS_TIMEZONE_OFFSET_MS
): number {
  const localMs = tsMs + tzOffsetMs;
  const msInDay = ((localMs % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY;
  return Math.floor(msInDay / MS_PER_MINUTE);
}

/** 匹配给定时间戳所在的分时电价时段 */
export function matchTariffSlot(
  tsMs: number,
  tariffSlots: TariffSlot[],
  tzOffsetMs: number = BUSINESS_TIMEZONE_OFFSET_MS
): TariffSlot {
  if (tariffSlots.length === 0) {
    throw new Error('tariffSlots 不能为空');
  }
  const minute = getMinuteOfDayInTz(tsMs, tzOffsetMs);
  for (const slot of tariffSlots) {
    const startMin = parseHhmmToMinutes(slot.start);
    const endMin = parseHhmmToMinutes(slot.end);
    if (startMin === endMin && tariffSlots.length === 1) {
      return slot;
    }
    if (startMin < endMin) {
      if (minute >= startMin && minute < endMin) return slot;
    } else {
      if (minute >= startMin || minute < endMin) return slot;
    }
  }
  return tariffSlots[0]!;
}

/** 找出严格位于 (startTsMs, endTsMs) 之间的所有电价时段切换点（支持跨多天、跨午夜） */
export function findTariffBoundariesBetween(
  startTsMs: number,
  endTsMs: number,
  tariffSlots: TariffSlot[],
  tzOffsetMs: number = BUSINESS_TIMEZONE_OFFSET_MS
): number[] {
  if (endTsMs <= startTsMs) return [];

  const boundaryMinutes = new Set<number>();
  for (const slot of tariffSlots) {
    boundaryMinutes.add(parseHhmmToMinutes(slot.start));
    boundaryMinutes.add(parseHhmmToMinutes(slot.end));
  }
  const sortedMinutes = [...boundaryMinutes].sort((a, b) => a - b);

  const startLocalDayStart =
    Math.floor((startTsMs + tzOffsetMs) / MS_PER_DAY) * MS_PER_DAY - tzOffsetMs;
  const endLocalDayStart =
    Math.floor((endTsMs + tzOffsetMs) / MS_PER_DAY) * MS_PER_DAY - tzOffsetMs;

  const result: number[] = [];
  for (let dayStart = startLocalDayStart; dayStart <= endLocalDayStart; dayStart += MS_PER_DAY) {
    for (const min of sortedMinutes) {
      const candidateTs = dayStart + min * MS_PER_MINUTE;
      if (candidateTs > startTsMs && candidateTs < endTsMs) {
        result.push(candidateTs);
      }
    }
  }
  return result;
}

/**
 * 跨光伏/市电时段分钟快照切片计费算法：
 * 严格满足数学恒等式：Σ(各档电量) === end_kwh - start_kwh，精度 0.001 kWh / ¥0.01（分）。
 */
export function calculateTimeSlicedBill(
  startTsMs: number,
  startKwhStr: string,
  endTsMs: number,
  endKwhStr: string,
  rawMinuteSnapshots: RawMeterSnapshot[],
  tariffSlots: TariffSlot[],
  prepayAmountFen: number,
  tzOffsetMs: number = BUSINESS_TIMEZONE_OFFSET_MS
): TimeSlicedBillResult {
  const startKwh = new Decimal(startKwhStr).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
  const rawEndKwh = new Decimal(endKwhStr).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
  const endKwh = Decimal.max(rawEndKwh, startKwh);
  const totalKwh = endKwh.minus(startKwh);

  if (totalKwh.isZero()) {
    return {
      totalKwh: '0.000',
      pvKwh: '0.000',
      gridKwh: '0.000',
      actualAmountFen: 0,
      refundAmountFen: prepayAmountFen,
      slices: [],
    };
  }

  // 1. 构建带首尾硬锚点的单调不减快照序列
  const points: SnapshotPoint[] = [{ tsMs: startTsMs, kwh: startKwh, source: 'START_ANCHOR' }];
  const sortedRaw = [...rawMinuteSnapshots]
    .filter((p) => p.tsMs > startTsMs && p.tsMs < endTsMs)
    .sort((a, b) => a.tsMs - b.tsMs);

  for (const raw of sortedRaw) {
    const prev = points[points.length - 1]!;
    const parsed = new Decimal(raw.kwhStr).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
    const clampedKwh = Decimal.min(Decimal.max(parsed, prev.kwh), endKwh);
    points.push({ tsMs: raw.tsMs, kwh: clampedKwh, source: 'MINUTE_TICK' });
  }
  points.push({ tsMs: endTsMs, kwh: endKwh, source: 'END_ANCHOR' });

  // 2. 在跨越电价边界的相邻点之间按时间线性插值切分点（应对断网跨越 10:00/16:00 等边界）
  const refinedPoints: SnapshotPoint[] = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    const pA = refinedPoints[refinedPoints.length - 1]!;
    const pB = points[i]!;
    const boundaries = findTariffBoundariesBetween(pA.tsMs, pB.tsMs, tariffSlots, tzOffsetMs);

    let cursorTs = pA.tsMs;
    let cursorKwh = pA.kwh;
    for (const bTs of boundaries) {
      const ratio = new Decimal(bTs - cursorTs).div(new Decimal(pB.tsMs - cursorTs));
      const interpKwh = cursorKwh
        .plus(pB.kwh.minus(cursorKwh).mul(ratio))
        .toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
      const safeKwh = Decimal.min(Decimal.max(interpKwh, cursorKwh), pB.kwh);
      refinedPoints.push({ tsMs: bTs, kwh: safeKwh, source: 'INTERPOLATED' });
      cursorTs = bTs;
      cursorKwh = safeKwh;
    }
    refinedPoints.push(pB);
  }

  // 3. 逐段裂项累加各费率档位电量（保证 Σ deltaKwh === endKwh - startKwh）
  const bucketMap = new Map<string, { slot: TariffSlot; kwh: Decimal }>();
  for (let i = 1; i < refinedPoints.length; i++) {
    const prev = refinedPoints[i - 1]!;
    const curr = refinedPoints[i]!;
    const deltaKwh = curr.kwh.minus(prev.kwh);
    if (deltaKwh.lte(0)) continue;

    const midTsMs = Math.floor((prev.tsMs + curr.tsMs) / 2);
    const matchedSlot = matchTariffSlot(midTsMs, tariffSlots, tzOffsetMs);
    const existing = bucketMap.get(matchedSlot.code);
    if (existing) {
      existing.kwh = existing.kwh.plus(deltaKwh);
    } else {
      bucketMap.set(matchedSlot.code, { slot: matchedSlot, kwh: deltaKwh });
    }
  }

  // 4. 先汇总同档位电量再乘单价四舍五入至整数分（杜绝逐分钟舍入漂移）
  let sumFeeFen = 0;
  const slices: BillingSliceItem[] = [];
  for (const [, { slot, kwh }] of bucketMap.entries()) {
    const feeFen = kwh.mul(slot.priceFen).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
    sumFeeFen += feeFen;
    slices.push({
      code: slot.code,
      label: slot.label,
      kwh: kwh.toFixed(3),
      priceFen: slot.priceFen,
      feeFen,
    });
  }

  // 5. 预付封顶保护与原路退差计算
  const actualAmountFen = Math.min(prepayAmountFen, Math.max(0, sumFeeFen));
  const refundAmountFen = prepayAmountFen - actualAmountFen;

  return {
    totalKwh: totalKwh.toFixed(3),
    pvKwh: (bucketMap.get('PV')?.kwh ?? new Decimal(0)).toFixed(3),
    gridKwh: (bucketMap.get('GRID')?.kwh ?? new Decimal(0)).toFixed(3),
    actualAmountFen,
    refundAmountFen,
    slices,
  };
}
