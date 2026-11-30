import { Decimal } from 'decimal.js';
import type { SimMessage } from './usr-gateway-sim.js';

/**
 * 方案 B 本地模拟器：单桩内置 4G Cat.1 模组直连 EMQX 的自定义 JSON 上报。
 * 与 `apps/server/src/iot/direct-4g-driver.ts` 的解析逻辑构成闭环验证。
 */

export const DIRECT_4G_SIM_MODES = [
  'CHARGING_7KW',
  'UNPLUGGED_0W',
  'POWER_LOSS_RESTART',
  'OFFLINE',
] as const;
export type Direct4gSimMode = (typeof DIRECT_4G_SIM_MODES)[number];

export interface Direct4gDeviceSnapshot {
  sn: string;
  relay: 'OPEN' | 'CLOSED';
  totalKwh: string;
  powerW: number;
  voltageV: number;
  currentA: number;
  rsrp: number;
}

export interface Direct4gDeviceSimOptions {
  /** 单桩设备序列号，方案 B 固定走 dev 命名空间 */
  sn: string;
  mode?: Direct4gSimMode;
  initialTotalKwh?: string;
  clock?: () => number;
}

/** 4G 直连断路器模拟器：JSON 遥测帧 + JSON ACK，内置 4 种准入场景 */
export class Direct4gDeviceSimulator {
  readonly sn: string;
  private _mode: Direct4gSimMode;
  private readonly clock: () => number;
  private lastTickMs: number;
  private totalKwh: Decimal;
  private relayClosed: boolean;
  private powerW = 0;
  private voltageV = 220;
  private currentA = 0;
  private rsrp = -75;

  constructor(options: Direct4gDeviceSimOptions) {
    this.sn = options.sn;
    this._mode = options.mode ?? 'CHARGING_7KW';
    this.clock = options.clock ?? (() => Date.now());
    this.lastTickMs = this.clock();
    this.totalKwh = new Decimal(options.initialTotalKwh ?? '0.000');
    this.relayClosed = false;
    this.applyMode();
  }

  get mode(): Direct4gSimMode {
    return this._mode;
  }

  get telemetryTopic(): string {
    return `tdcharge/v1/dev/${this.sn}/up/telemetry`;
  }

  get ackTopic(): string {
    return `tdcharge/v1/dev/${this.sn}/up/ack`;
  }

  get cmdTopic(): string {
    return `tdcharge/v1/dev/${this.sn}/down/cmd`;
  }

  snapshot(): Direct4gDeviceSnapshot {
    return {
      sn: this.sn,
      relay: this.relayClosed ? 'CLOSED' : 'OPEN',
      totalKwh: this.totalKwh.toFixed(3),
      powerW: this.powerW,
      voltageV: this.voltageV,
      currentA: this.currentA,
      rsrp: this.rsrp,
    };
  }

  setMode(mode: Direct4gSimMode): void {
    this._mode = mode;
    this.applyMode();
  }

  tick(nowMs: number = this.clock()): void {
    const deltaMs = nowMs - this.lastTickMs;
    this.lastTickMs = nowMs;
    if (this._mode === 'OFFLINE' || deltaMs <= 0) return;
    if (!this.relayClosed || this.powerW <= 0) return;
    const deltaKwh = new Decimal(this.powerW).div(1000).mul(deltaMs).div(3_600_000);
    this.totalKwh = this.totalKwh.add(deltaKwh).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
  }

  /** 掉电重启：表底非易失保持，继电器自锁分闸 */
  simulatePowerLossRestart(): void {
    this.relayClosed = false;
    this.powerW = 0;
    this.currentA = 0;
    this._mode = 'POWER_LOSS_RESTART';
    this.lastTickMs = this.clock();
  }

  /** JSON 遥测上行；OFFLINE 返回 null */
  buildTelemetryMessage(nowMs: number = this.clock()): SimMessage | null {
    if (this._mode === 'OFFLINE') return null;
    this.tick(nowMs);
    return {
      topic: this.telemetryTopic,
      payload: JSON.stringify({
        sn: this.sn,
        ts: nowMs,
        relay: this.relayClosed ? 'CLOSED' : 'OPEN',
        totalKwh: this.totalKwh.toFixed(3),
        powerW: this.powerW,
        voltageV: this.voltageV,
        currentA: this.currentA,
        rsrp: this.rsrp,
      }),
    };
  }

  /** JSON 指令 ACK；OFFLINE 模式下不回 ACK */
  handleCommand(command: string | Record<string, unknown>): SimMessage | null {
    if (this._mode === 'OFFLINE') return null;
    const parsed = typeof command === 'string' ? (JSON.parse(command) as Record<string, unknown>) : command;
    const action = parsed.action;
    if (action !== 'RELAY_CLOSE' && action !== 'RELAY_OPEN') return null;
    const closed = action === 'RELAY_CLOSE';
    this.relayClosed = closed;
    if (!closed) {
      this.powerW = 0;
      this.currentA = 0;
    }
    return {
      topic: this.ackTopic,
      payload: JSON.stringify({
        cmdId: parsed.cmdId,
        sn: this.sn,
        slaveId: 1,
        ok: true,
        relay: closed ? 'CLOSED' : 'OPEN',
      }),
    };
  }

  private applyMode(): void {
    switch (this._mode) {
      case 'CHARGING_7KW':
        this.relayClosed = true;
        this.powerW = 7000;
        this.currentA = Number(new Decimal(7000).div(this.voltageV).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toString());
        break;
      case 'UNPLUGGED_0W':
        this.relayClosed = true;
        this.powerW = 0;
        this.currentA = 0;
        break;
      case 'POWER_LOSS_RESTART':
      case 'OFFLINE':
        this.relayClosed = false;
        this.powerW = 0;
        this.currentA = 0;
        break;
    }
  }
}
