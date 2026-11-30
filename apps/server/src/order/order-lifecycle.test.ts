import { describe, expect, it } from 'vitest';
import type { TariffSlot } from '@tdcharge/shared';
import type { RawMeterSnapshot } from '../billing/time-slice-calculator.js';
import { WechatPayMockProvider } from '../wechat/pay-provider.js';
import {
  OrderLifecycleService,
  type ChargerStateRecord,
  type OrderLifecycleRepository,
  type OrderRecord,
  type SwitchCommandDispatcher,
} from './order-lifecycle.js';

const SLOTS: TariffSlot[] = [
  { code: 'PV', label: '光伏绿电优惠', start: '10:00', end: '16:00', priceFen: 50 },
  { code: 'GRID', label: '市电常规时段', start: '16:00', end: '10:00', priceFen: 90 },
];

function createHarness() {
  const orders = new Map<string, OrderRecord>();
  const chargers = new Map<number, ChargerStateRecord>();
  const snapshots = new Map<string, RawMeterSnapshot[]>();
  const sentCommands: Array<{ action: string; triggerBy: string; orderNo: string | null }> = [];

  chargers.set(1, {
    chargerId: 1,
    chargerCode: 'TD-AC01',
    endpointSn: 'GW-001',
    modbusSlaveId: 1,
    opStatus: 'IDLE',
    relayState: 'OPEN',
    lastTotalKwh: '100.000',
    currentOrderNo: null,
    lastSeenAtMs: Date.now(),
  });

  const repo: OrderLifecycleRepository = {
    async getOrder(orderNo) {
      return orders.get(orderNo) ?? null;
    },
    async saveOrder(order) {
      orders.set(order.orderNo, { ...order });
    },
    async getCharger(chargerId) {
      return chargers.get(chargerId) ?? null;
    },
    async saveCharger(charger) {
      chargers.set(charger.chargerId, { ...charger });
    },
    async getOrderSnapshots(orderNo) {
      return snapshots.get(orderNo) ?? [];
    },
  };

  const dispatcher: SwitchCommandDispatcher = {
    async sendSwitch(params) {
      sentCommands.push({
        action: params.action,
        triggerBy: params.triggerBy,
        orderNo: params.orderNo,
      });
      return { cmdId: `CMD_${sentCommands.length}` };
    },
  };

  const pay = new WechatPayMockProvider();
  const svc = new OrderLifecycleService(repo, pay, dispatcher);

  return { orders, chargers, snapshots, sentCommands, svc };
}

function seedCreatedOrder(orderNo: string): OrderRecord {
  return {
    orderNo,
    chargerId: 1,
    chargerCode: 'TD-AC01',
    endpointSn: 'GW-001',
    modbusSlaveId: 1,
    employeeId: 101,
    status: 'CREATED',
    prepayAmountFen: 3000,
    wxTransactionId: null,
    wxOutRefundNo: null,
    wxRefundId: null,
    tariffSlots: SLOTS,
    startKwh: null,
    endKwh: null,
    bill: null,
    stopReason: null,
    settleIdempotencyKey: null,
    paidAtMs: null,
    chargingStartedAtMs: null,
    endedAtMs: null,
    settledAtMs: null,
  };
}

describe('OrderLifecycleService', () => {
  it('runs T5 end-to-end prepay -> relay close -> cross-tariff settle -> auto refund', async () => {
    const { orders, chargers, snapshots, sentCommands, svc } = createHarness();
    orders.set('TD20261201001', seedCreatedOrder('TD20261201001'));

    const tPay = new Date('2026-12-01T09:30:00+08:00').getTime();
    await svc.onPaymentConfirmed('TD20261201001', 'wx_tx_001', tPay);
    await svc.onRelayClosedConfirmed('TD20261201001', '100.000', tPay + 2000);

    snapshots.set('TD20261201001', [
      { tsMs: new Date('2026-12-01T10:00:00+08:00').getTime(), kwhStr: '103.000' },
    ]);

    const tStop = new Date('2026-12-01T10:30:00+08:00').getTime();
    await svc.requestStopCharging('TD20261201001', 'USER_CLICK', tStop);
    const done = await svc.finalizeSettlementWithEndKwh('TD20261201001', '106.000', tStop + 1000);

    expect(done.status).toBe('COMPLETED');
    // 3 kWh @ 90 fen + 3 kWh @ 50 fen = 420 fen; refund = 2580 fen
    expect(done.bill?.actualAmountFen).toBe(420);
    expect(done.bill?.refundAmountFen).toBe(2580);
    expect(done.wxOutRefundNo).toBe('RF_TD20261201001');
    expect(chargers.get(1)?.opStatus).toBe('IDLE');
    expect(sentCommands.map((c) => c.action)).toEqual(['RELAY_CLOSE', 'RELAY_OPEN']);

    // Idempotent duplicate settlement call returns cleanly without double refund
    const replay = await svc.finalizeSettlementWithEndKwh('TD20261201001', '106.000', tStop + 2000);
    expect(replay.status).toBe('COMPLETED');
  });

  it('triggers T6 15s open-timeout full refund + protective RELAY_OPEN + orphan relay kill', async () => {
    const { orders, chargers, sentCommands, svc } = createHarness();
    orders.set('TD20261201002', seedCreatedOrder('TD20261201002'));

    const t0 = 1_700_000_000_000;
    await svc.onPaymentConfirmed('TD20261201002', 'wx_tx_002', t0);

    const early = await svc.handleOpenTimeoutIfExpired('TD20261201002', t0 + 10_000);
    expect(early.triggered).toBe(false);

    const timedOut = await svc.handleOpenTimeoutIfExpired('TD20261201002', t0 + 15_000);
    expect(timedOut.triggered).toBe(true);
    expect(timedOut.order.status).toBe('REFUNDED_ABNORMAL');
    expect(timedOut.order.bill?.refundAmountFen).toBe(3000);
    expect(chargers.get(1)?.currentOrderNo).toBeNull();

    // Late packet closes relay at t0 + 18s -> orphan kill must immediately send RELAY_OPEN
    const orphan = await svc.checkOrphanRelayKill(1, 'CLOSED');
    expect(orphan.killed).toBe(true);
    expect(sentCommands[sentCommands.length - 1]).toEqual({
      action: 'RELAY_OPEN',
      triggerBy: 'ORPHAN_KILL',
      orderNo: null,
    });
  });

  it('handles offline stop via SETTLE_PENDING_SYNC and completes on reconnect sync', async () => {
    const { orders, svc } = createHarness();
    orders.set('TD20261201003', seedCreatedOrder('TD20261201003'));

    const tStart = new Date('2026-12-01T10:00:00+08:00').getTime();
    await svc.onPaymentConfirmed('TD20261201003', 'wx_tx_003', tStart);
    await svc.onRelayClosedConfirmed('TD20261201003', '100.000', tStart + 1000);
    await svc.requestStopCharging('TD20261201003', 'LOW_POWER_15M', tStart + 3600_000);

    const pending = await svc.markSettlePendingSync('TD20261201003');
    expect(pending.status).toBe('SETTLE_PENDING_SYNC');

    const settled = await svc.finalizeSettlementWithEndKwh(
      'TD20261201003',
      '104.000',
      tStart + 3900_000
    );
    expect(settled.status).toBe('COMPLETED');
    // 4 kWh @ 50 fen = 200 fen
    expect(settled.bill?.actualAmountFen).toBe(200);
    expect(settled.bill?.refundAmountFen).toBe(2800);
  });
});
