import { randomUUID } from 'node:crypto';
import type { NormalizedTelemetry } from '@tdcharge/shared';
import { evaluateLowPowerGuardian } from '../guardian/low-power-guardian.js';
import type { DriverRegistry } from '../iot/index.js';
import type { OrderLifecycleService, SwitchCommandDispatcher } from '../order/order-lifecycle.js';
import type { TongdaRuntimeStore } from './store-port.js';

export interface MqttTransport {
  publish(topic: string, payload: Uint8Array | string, qos: 1): Promise<void> | void;
}

/**
 * 物联网运行时桥接器：
 * 面向 TongdaRuntimeStore 统一端口编程，兼容 InMemoryTongdaStore 与 DrizzleMysqlTongdaStore。
 */
export class IotRuntimeBridge implements SwitchCommandDispatcher {
  constructor(
    private readonly store: TongdaRuntimeStore,
    private readonly drivers: DriverRegistry,
    private readonly transport: MqttTransport,
    private readonly now: () => number = () => Date.now()
  ) {}

  private orderLifecycle: OrderLifecycleService | null = null;

  attachOrderLifecycle(svc: OrderLifecycleService): void {
    this.orderLifecycle = svc;
  }

  async sendSwitch(params: {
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
  }): Promise<{ cmdId: string }> {
    const charger = await this.store.getIotCharger(params.chargerId);
    const driverType = charger?.driverType ?? 'USR_MODBUS_MQTT';
    const driver = this.drivers.resolve(driverType);
    const cmdId = `CMD_${randomUUID().slice(0, 12)}`;
    const packet = driver.buildSwitchPacket({
      endpointSn: params.endpointSn,
      modbusSlaveId: params.modbusSlaveId,
      action: params.action,
      cmdId,
    });
    await this.transport.publish(packet.topic, packet.payload, packet.qos);
    return { cmdId };
  }

  async handleUpstreamMessage(topic: string, payload: Uint8Array, nowMs: number = this.now()): Promise<void> {
    const isGw = topic.includes('/gw/');
    const driver = this.drivers.resolve(isGw ? 'USR_MODBUS_MQTT' : 'DIRECT_4G_JSON');

    if (topic.endsWith('/up/telemetry')) {
      const frames = driver.parseTelemetry(topic, payload);
      for (const frame of frames) {
        await this.processTelemetryFrame(frame, nowMs);
      }
      return;
    }

    if (topic.endsWith('/up/ack')) {
      const ack = driver.parseCommandAck(topic, payload);
      if (!ack || !ack.ok || !this.orderLifecycle) return;
      const charger = await this.store.findIotChargerByEndpointSlave(ack.endpointSn, ack.slaveId);
      if (!charger || !charger.currentOrderNo) return;
      const order = await this.store.getOrder(charger.currentOrderNo);
      if (!order) return;

      if (ack.relayState === 'CLOSED' && order.status === 'PAID_OPENING') {
        await this.orderLifecycle.onRelayClosedConfirmed(order.orderNo, charger.lastTotalKwh, nowMs);
      } else if (
        ack.relayState === 'OPEN' &&
        (order.status === 'STOPPING' || order.status === 'SETTLE_PENDING_SYNC')
      ) {
        await this.orderLifecycle.finalizeSettlementWithEndKwh(order.orderNo, charger.lastTotalKwh, nowMs);
      }
    }
  }

  private async processTelemetryFrame(frame: NormalizedTelemetry, nowMs: number): Promise<void> {
    const charger = await this.store.findIotChargerByEndpointSlave(frame.endpointSn, frame.modbusSlaveId);
    if (!charger) return;

    await this.store.updateChargerTelemetry({
      chargerId: charger.chargerId,
      relayState: frame.relayState,
      totalKwh: frame.totalKwh,
      powerW: frame.powerW,
      voltageV: frame.voltageV,
      currentA: frame.currentA,
      seenAtMs: nowMs,
    });

    if (!this.orderLifecycle) return;

    if (charger.currentOrderNo === null && frame.relayState === 'CLOSED') {
      await this.orderLifecycle.checkOrphanRelayKill(charger.chargerId, frame.relayState);
      return;
    }

    if (!charger.currentOrderNo) return;
    const order = await this.store.getOrder(charger.currentOrderNo);
    if (!order) return;

    if (order.status === 'PAID_OPENING' && frame.relayState === 'CLOSED') {
      await this.orderLifecycle.onRelayClosedConfirmed(order.orderNo, frame.totalKwh, nowMs);
      return;
    }

    if (order.status === 'CHARGING') {
      await this.store.appendSnapshot(order.orderNo, { tsMs: nowMs, kwhStr: frame.totalKwh });
      await this.evaluateOrderGuardian(order.orderNo, nowMs);
      return;
    }

    if ((order.status === 'STOPPING' || order.status === 'SETTLE_PENDING_SYNC') && frame.relayState === 'OPEN') {
      await this.orderLifecycle.finalizeSettlementWithEndKwh(order.orderNo, frame.totalKwh, nowMs);
    }
  }

  async runPeriodicGuardianTick(nowMs: number = this.now()): Promise<void> {
    if (!this.orderLifecycle) return;

    for (const opening of await this.store.listPaidOpeningOrders()) {
      await this.orderLifecycle.handleOpenTimeoutIfExpired(opening.orderNo, nowMs);
    }

    for (const charging of await this.store.listChargingOrders()) {
      await this.evaluateOrderGuardian(charging.orderNo, nowMs);
    }
  }

  private async evaluateOrderGuardian(orderNo: string, nowMs: number): Promise<void> {
    if (!this.orderLifecycle) return;
    const order = await this.store.getOrder(orderNo);
    if (!order || order.status !== 'CHARGING' || order.chargingStartedAtMs === null) return;
    const charger = await this.store.getIotCharger(order.chargerId);
    if (!charger) return;

    const meta = await this.store.getGuardianMeta(orderNo);
    const decision = evaluateLowPowerGuardian(
      {
        orderNo,
        chargingStartedAtMs: order.chargingStartedAtMs,
        loadDetected: meta.loadDetected,
        lowPowerSinceMs: meta.lowPowerSinceMs,
        chargerLastSeenAtMs: charger.lastSeenAtMs,
        chargerLastPowerW: charger.lastPowerW,
      },
      nowMs
    );

    if (decision.action === 'UPDATE_LOAD_STATE') {
      await this.store.setGuardianMeta(orderNo, {
        loadDetected: decision.loadDetected,
        lowPowerSinceMs: decision.lowPowerSinceMs,
      });
    } else if (decision.action === 'TRIGGER_AUTO_STOP') {
      await this.orderLifecycle.requestStopCharging(orderNo, 'LOW_POWER_15M', nowMs);
    }
  }
}
