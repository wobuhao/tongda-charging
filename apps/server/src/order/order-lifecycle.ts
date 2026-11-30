import {
  RELAY_OPEN_TIMEOUT_MS,
  type OrderStatus,
  type StopReason,
  type TariffSlot,
} from '@tdcharge/shared';
import {
  calculateTimeSlicedBill,
  type RawMeterSnapshot,
  type TimeSlicedBillResult,
} from '../billing/time-slice-calculator.js';
import {
  buildDeterministicOutRefundNo,
  type IWechatPayProvider,
} from '../wechat/pay-provider.js';

export interface OrderRecord {
  orderNo: string;
  chargerId: number;
  chargerCode: string;
  endpointSn: string;
  modbusSlaveId: number;
  employeeId: number;
  status: OrderStatus;
  prepayAmountFen: number;
  wxTransactionId: string | null;
  wxOutRefundNo: string | null;
  wxRefundId: string | null;
  tariffSlots: TariffSlot[];
  startKwh: string | null;
  endKwh: string | null;
  bill: TimeSlicedBillResult | null;
  stopReason: StopReason | null;
  settleIdempotencyKey: string | null;
  paidAtMs: number | null;
  chargingStartedAtMs: number | null;
  endedAtMs: number | null;
  settledAtMs: number | null;
}

export interface ChargerStateRecord {
  chargerId: number;
  chargerCode: string;
  endpointSn: string;
  modbusSlaveId: number;
  opStatus: 'IDLE' | 'OPENING' | 'CHARGING' | 'FAULT' | 'OFFLINE' | 'SPARE';
  relayState: 'OPEN' | 'CLOSED' | 'UNKNOWN';
  lastTotalKwh: string;
  currentOrderNo: string | null;
  lastSeenAtMs: number | null;
}

export interface SwitchCommandDispatcher {
  sendSwitch(params: {
    chargerId: number;
    endpointSn: string;
    modbusSlaveId: number;
    action: 'RELAY_CLOSE' | 'RELAY_OPEN';
    orderNo: string | null;
    triggerBy:
      | 'PAYMENT_CALLBACK'
      | 'USER_STOP'
      | 'GUARD_LOW_POWER'
      | 'TIMEOUT_ROLLBACK'
      | 'ORPHAN_KILL'
      | 'ADMIN_MANUAL';
  }): Promise<{ cmdId: string }>;
}

export interface OrderLifecycleRepository {
  getOrder(orderNo: string): Promise<OrderRecord | null>;
  saveOrder(order: OrderRecord): Promise<void>;
  getCharger(chargerId: number): Promise<ChargerStateRecord | null>;
  saveCharger(charger: ChargerStateRecord): Promise<void>;
  getOrderSnapshots(orderNo: string): Promise<RawMeterSnapshot[]>;
}

/**
 * 订单全生命周期核心状态机服务：
 * - 支付回调确认 → 锁定 start_kwh → 下发合闸指令（PAID_OPENING）
 * - 15 秒合闸超时自动兜底 → 补发分闸 + 微信全额原路退款（OPEN_FAILED_REFUNDING → REFUNDED_ABNORMAL）
 * - 孤儿合闸防护（Orphan Relay Kill）→ 无有效订单却物理合闸时立即强制分闸
 * - 结束充电 / <50W 满充守护 → 稳态表底切片核算 + 双重幂等（settleIdempotencyKey + RF_orderNo）原路退差
 * - 断网暂未获稳态表底 → 转入 SETTLE_PENDING_SYNC，重连补报真实 end_kwh 后自动闭环结算
 */
export class OrderLifecycleService {
  constructor(
    private readonly repo: OrderLifecycleRepository,
    private readonly payProvider: IWechatPayProvider,
    private readonly switchDispatcher: SwitchCommandDispatcher
  ) {}

  /** 支付异步回调成功：锁定起始表底并下发合闸指令 */
  async onPaymentConfirmed(
    orderNo: string,
    wxTransactionId: string,
    nowMs: number = Date.now()
  ): Promise<OrderRecord> {
    const order = await this.requireOrder(orderNo);
    // 幂等：重复回调直接返回
    if (order.status !== 'CREATED') {
      return order;
    }

    const charger = await this.requireCharger(order.chargerId);
    order.status = 'PAID_OPENING';
    order.wxTransactionId = wxTransactionId;
    order.paidAtMs = nowMs;
    order.startKwh = charger.lastTotalKwh;
    await this.repo.saveOrder(order);

    charger.opStatus = 'OPENING';
    charger.currentOrderNo = order.orderNo;
    await this.repo.saveCharger(charger);

    await this.switchDispatcher.sendSwitch({
      chargerId: charger.chargerId,
      endpointSn: charger.endpointSn,
      modbusSlaveId: charger.modbusSlaveId,
      action: 'RELAY_CLOSE',
      orderNo: order.orderNo,
      triggerBy: 'PAYMENT_CALLBACK',
    });

    return order;
  }

  /** 设备合闸确认成功：进入 CHARGING 计费态 */
  async onRelayClosedConfirmed(
    orderNo: string,
    confirmedTotalKwh: string,
    nowMs: number = Date.now()
  ): Promise<OrderRecord> {
    const order = await this.requireOrder(orderNo);
    if (order.status !== 'PAID_OPENING') {
      return order;
    }

    order.status = 'CHARGING';
    order.chargingStartedAtMs = nowMs;
    if (order.startKwh === null) {
      order.startKwh = confirmedTotalKwh;
    }
    await this.repo.saveOrder(order);

    const charger = await this.requireCharger(order.chargerId);
    charger.opStatus = 'CHARGING';
    charger.relayState = 'CLOSED';
    charger.lastTotalKwh = confirmedTotalKwh;
    charger.lastSeenAtMs = nowMs;
    await this.repo.saveCharger(charger);

    return order;
  }

  /** T6 核心兜底：15 秒合闸超时自动保护性分闸 + 100% 全额原路退款 */
  async handleOpenTimeoutIfExpired(
    orderNo: string,
    nowMs: number = Date.now()
  ): Promise<{ triggered: boolean; order: OrderRecord }> {
    const order = await this.requireOrder(orderNo);
    if (order.status !== 'PAID_OPENING' || order.paidAtMs === null) {
      return { triggered: false, order };
    }
    if (nowMs - order.paidAtMs < RELAY_OPEN_TIMEOUT_MS) {
      return { triggered: false, order };
    }

    order.status = 'OPEN_FAILED_REFUNDING';
    order.stopReason = 'OPEN_TIMEOUT_15S';
    order.endedAtMs = nowMs;
    await this.repo.saveOrder(order);

    // 1. 补发保护性分闸指令防迟到报文导致空载带电
    await this.switchDispatcher.sendSwitch({
      chargerId: order.chargerId,
      endpointSn: order.endpointSn,
      modbusSlaveId: order.modbusSlaveId,
      action: 'RELAY_OPEN',
      orderNo: order.orderNo,
      triggerBy: 'TIMEOUT_ROLLBACK',
    });

    // 2. 释放桩占用状态
    const charger = await this.requireCharger(order.chargerId);
    if (charger.currentOrderNo === order.orderNo) {
      charger.currentOrderNo = null;
      charger.opStatus = 'OFFLINE';
      await this.repo.saveCharger(charger);
    }

    // 3. 发起 100% 全额原路退款（确定性 RF_orderNo 幂等防重退）
    const refund = await this.payProvider.createRefund({
      orderNo: order.orderNo,
      wxTransactionId: order.wxTransactionId ?? '',
      totalAmountFen: order.prepayAmountFen,
      refundAmountFen: order.prepayAmountFen,
      reason: '断路器合闸超时15秒自动全额退款',
    });

    order.status = 'REFUNDED_ABNORMAL';
    order.wxOutRefundNo = refund.outRefundNo;
    order.wxRefundId = refund.wxRefundId;
    order.bill = {
      totalKwh: '0.000',
      pvKwh: '0.000',
      gridKwh: '0.000',
      actualAmountFen: 0,
      refundAmountFen: order.prepayAmountFen,
      slices: [],
    };
    order.settledAtMs = nowMs;
    await this.repo.saveOrder(order);

    return { triggered: true, order };
  }

  /** 孤儿合闸防护（Orphan Relay Kill）：无进行中订单却检测到物理合闸时立即强制分闸 */
  async checkOrphanRelayKill(
    chargerId: number,
    reportedRelayState: 'OPEN' | 'CLOSED'
  ): Promise<{ killed: boolean }> {
    if (reportedRelayState !== 'CLOSED') {
      return { killed: false };
    }
    const charger = await this.requireCharger(chargerId);
    if (charger.currentOrderNo !== null) {
      return { killed: false };
    }
    await this.switchDispatcher.sendSwitch({
      chargerId: charger.chargerId,
      endpointSn: charger.endpointSn,
      modbusSlaveId: charger.modbusSlaveId,
      action: 'RELAY_OPEN',
      orderNo: null,
      triggerBy: 'ORPHAN_KILL',
    });
    return { killed: true };
  }

  /** 发起停止充电（用户主动 / <50W 满充守护 / 管理员急停） */
  async requestStopCharging(
    orderNo: string,
    stopReason: StopReason,
    nowMs: number = Date.now()
  ): Promise<OrderRecord> {
    const order = await this.requireOrder(orderNo);
    if (order.status !== 'CHARGING') {
      return order;
    }

    order.status = 'STOPPING';
    order.stopReason = stopReason;
    order.endedAtMs = nowMs;
    await this.repo.saveOrder(order);

    await this.switchDispatcher.sendSwitch({
      chargerId: order.chargerId,
      endpointSn: order.endpointSn,
      modbusSlaveId: order.modbusSlaveId,
      action: 'RELAY_OPEN',
      orderNo: order.orderNo,
      triggerBy:
        stopReason === 'LOW_POWER_15M'
          ? 'GUARD_LOW_POWER'
          : stopReason === 'ADMIN_FORCE'
            ? 'ADMIN_MANUAL'
            : 'USER_STOP',
    });

    return order;
  }

  /** 断网等待稳态表底挂起（严禁拿旧缓存表底估算结算） */
  async markSettlePendingSync(orderNo: string): Promise<OrderRecord> {
    const order = await this.requireOrder(orderNo);
    if (order.status === 'STOPPING') {
      order.status = 'SETTLE_PENDING_SYNC';
      await this.repo.saveOrder(order);
    }
    return order;
  }

  /**
   * 收到分闸稳态真实表底 end_kwh 后完成切片计费与微信原路退差。
   * 具备 settleIdempotencyKey + RF_orderNo 双重幂等保护。
   */
  async finalizeSettlementWithEndKwh(
    orderNo: string,
    endKwhStr: string,
    nowMs: number = Date.now()
  ): Promise<OrderRecord> {
    const order = await this.requireOrder(orderNo);
    if (order.status === 'COMPLETED') {
      return order;
    }
    if (order.status !== 'STOPPING' && order.status !== 'SETTLE_PENDING_SYNC') {
      throw new Error(`订单 ${orderNo} 当前状态 ${order.status} 不允许进入结算`);
    }

    const idempKey = `${order.orderNo}:${endKwhStr}`;
    if (order.settleIdempotencyKey === idempKey) {
      return order;
    }

    order.status = 'SETTLING';
    order.endKwh = endKwhStr;
    order.settleIdempotencyKey = idempKey;
    order.endedAtMs = order.endedAtMs ?? nowMs;
    await this.repo.saveOrder(order);

    const snapshots = await this.repo.getOrderSnapshots(order.orderNo);
    const startTsMs = order.chargingStartedAtMs ?? order.paidAtMs ?? nowMs;
    const bill = calculateTimeSlicedBill(
      startTsMs,
      order.startKwh ?? endKwhStr,
      order.endedAtMs,
      endKwhStr,
      snapshots,
      order.tariffSlots,
      order.prepayAmountFen
    );

    order.bill = bill;
    if (bill.refundAmountFen > 0) {
      const refund = await this.payProvider.createRefund({
        orderNo: order.orderNo,
        wxTransactionId: order.wxTransactionId ?? '',
        totalAmountFen: order.prepayAmountFen,
        refundAmountFen: bill.refundAmountFen,
        reason: '通达员工充电结束自动原路退差',
      });
      order.wxOutRefundNo = refund.outRefundNo;
      order.wxRefundId = refund.wxRefundId;
    } else {
      order.wxOutRefundNo = buildDeterministicOutRefundNo(order.orderNo);
    }

    order.status = 'COMPLETED';
    order.settledAtMs = nowMs;
    await this.repo.saveOrder(order);

    const charger = await this.requireCharger(order.chargerId);
    if (charger.currentOrderNo === order.orderNo) {
      charger.currentOrderNo = null;
      charger.opStatus = 'IDLE';
    }
    charger.relayState = 'OPEN';
    charger.lastTotalKwh = endKwhStr;
    charger.lastSeenAtMs = nowMs;
    await this.repo.saveCharger(charger);

    return order;
  }

  private async requireOrder(orderNo: string): Promise<OrderRecord> {
    const order = await this.repo.getOrder(orderNo);
    if (!order) throw new Error(`未找到订单: ${orderNo}`);
    return order;
  }

  private async requireCharger(chargerId: number): Promise<ChargerStateRecord> {
    const charger = await this.repo.getCharger(chargerId);
    if (!charger) throw new Error(`未找到充电桩: ${chargerId}`);
    return charger;
  }
}
