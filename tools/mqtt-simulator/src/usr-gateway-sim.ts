import { Decimal } from 'decimal.js';

/**
 * 方案 A 本地模拟器：有人 USR-DR512 4G Cat.1 网关 + 01~04 号 RS485 智能计量断路器。
 *
 * 本文件从「断路器固件」视角独立实现寄存器编码与 Modbus-RTU 组帧，与云端驱动
 * `apps/server/src/iot/usr-dr512-driver.ts` 的解析逻辑构成闭环：
 * 模拟器编码 → 驱动解码 → 断言一致；寄存器布局以固件规格为准，与
 * `apps/server/config/modbus-register-map.json` 保持一致，任何漂移都会被往返测试暴露。
 */

/** FC05 写单线圈合闸值（0xFF00 合闸 / 0x0000 分闸） */
const COIL_CLOSED_VALUE = 0xff00;

/** 固件寄存器布局（36mm 2P63A RS485 智能计量断路器），地址相对遥测块起始 0 */
export const FIRMWARE_REGISTER_LAYOUT = {
  telemetryBlockStart: 0,
  telemetryBlockCount: 8,
  totalKwh: { address: 0, registerCount: 2, scale: 0.001 },
  voltageV: { address: 2, registerCount: 1, scale: 0.1 },
  currentA: { address: 3, registerCount: 1, scale: 0.01 },
  powerW: { address: 4, registerCount: 2, scale: 0.1 },
  signalRsrpDbm: { address: 6, registerCount: 1, scale: 1 },
  relayState: { address: 7, registerCount: 1, closedValue: 1, openValue: 0 },
} as const;

/** 模拟器工作模式（对应 T1/T2 协议自动化验证场景） */
export const USR_SIM_MODES = [
  'CHARGING_7KW',
  'UNPLUGGED_0W',
  'POWER_LOSS_RESTART',
  'OFFLINE',
] as const;
export type UsrSimMode = (typeof USR_SIM_MODES)[number];

export interface SimMessage {
  topic: string;
  payload: string;
}

export interface BreakerSlaveSnapshot {
  slaveId: number;
  relayState: 'OPEN' | 'CLOSED';
  powerW: number;
  voltageV: number;
  currentA: number;
  totalKwh: string;
  signalRsrpDbm: number;
}

/** 标准 Modbus CRC16（与固件一致：多项式 0xA001 反射、初值 0xFFFF、无最终异或） */
export function modbusCrc16(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i]!;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x0001) !== 0 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
    }
  }
  return crc & 0xffff;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i]!.toString(16).padStart(2, '0');
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().replace(/\s+/g, '');
  if (clean.length === 0 || clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) {
    throw new Error(`非法十六进制报文: ${hex}`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function appendCrcLittleEndian(pdu: number[]): Uint8Array {
  const body = Uint8Array.from(pdu);
  const crc = modbusCrc16(body);
  const frame = new Uint8Array(body.length + 2);
  frame.set(body, 0);
  frame[body.length] = crc & 0xff;
  frame[body.length + 1] = (crc >>> 8) & 0xff;
  return frame;
}

/** FC03 响应帧：从站号 + 0x03 + 字节数 + 寄存器数据（大端、高字在前）+ CRC */
export function buildFc03ResponseFrame(slaveId: number, registers: readonly number[]): Uint8Array {
  const pdu: number[] = [slaveId & 0xff, 0x03, registers.length * 2];
  for (const register of registers) {
    pdu.push((register >>> 8) & 0xff, register & 0xff);
  }
  return appendCrcLittleEndian(pdu);
}

function toRaw(value: Decimal | number, scale: number): number {
  const raw = new Decimal(value instanceof Decimal ? value : String(value))
    .div(scale)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  return Number(raw.toString());
}

function splitUint32(raw: number): [number, number] {
  const high = Math.floor(raw / 65536) & 0xffff;
  const low = raw % 65536;
  return [high, low];
}

function splitInt32(raw: number): [number, number] {
  const normalized = raw < 0 ? raw + 0x1_0000_0000 : raw;
  return splitUint32(normalized);
}

function toInt16Word(value: number): number {
  return value < 0 ? value + 0x1_0000 : value & 0xffff;
}

/** 单台 RS485 断路器的固件状态机（磁保持继电器 + 非易失电能表底） */
class BreakerSlave {
  readonly slaveId: number;
  private totalKwh: Decimal;
  private _relayClosed: boolean;
  powerW = 0;
  voltageV = 220;
  currentA = 0;
  signalRsrpDbm = -75;

  constructor(slaveId: number, initialTotalKwh: string, relayClosed: boolean) {
    this.slaveId = slaveId;
    this.totalKwh = new Decimal(initialTotalKwh);
    this._relayClosed = relayClosed;
  }

  get relayClosed(): boolean {
    return this._relayClosed;
  }

  setRelay(closed: boolean): void {
    this._relayClosed = closed;
  }

  /** 表底为掉电非易失量，仅在带电且合闸且有功率时累加 */
  accumulateEnergy(deltaMs: number): void {
    if (!this._relayClosed || this.powerW <= 0 || deltaMs <= 0) return;
    const deltaKwh = new Decimal(this.powerW).div(1000).mul(deltaMs).div(3_600_000);
    this.totalKwh = this.totalKwh.add(deltaKwh).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
  }

  snapshot(): BreakerSlaveSnapshot {
    return {
      slaveId: this.slaveId,
      relayState: this._relayClosed ? 'CLOSED' : 'OPEN',
      powerW: this.powerW,
      voltageV: this.voltageV,
      currentA: this.currentA,
      totalKwh: this.totalKwh.toFixed(3),
      signalRsrpDbm: this.signalRsrpDbm,
    };
  }

  /** 按固件点表编码为 8 个原始寄存器字（遥测块起始地址 0） */
  toRegisterWords(): number[] {
    const layout = FIRMWARE_REGISTER_LAYOUT;
    const words = new Array<number>(layout.telemetryBlockCount).fill(0);
    const totalRaw = toRaw(this.totalKwh, layout.totalKwh.scale);
    const [totalHigh, totalLow] = splitUint32(totalRaw);
    words[layout.totalKwh.address] = totalHigh;
    words[layout.totalKwh.address + 1] = totalLow;
    words[layout.voltageV.address] = toRaw(this.voltageV, layout.voltageV.scale) & 0xffff;
    words[layout.currentA.address] = toRaw(this.currentA, layout.currentA.scale) & 0xffff;
    const [powerHigh, powerLow] = splitInt32(toRaw(this.powerW, layout.powerW.scale));
    words[layout.powerW.address] = powerHigh;
    words[layout.powerW.address + 1] = powerLow;
    words[layout.signalRsrpDbm.address] = toInt16Word(toRaw(this.signalRsrpDbm, layout.signalRsrpDbm.scale));
    words[layout.relayState.address] = this._relayClosed
      ? layout.relayState.closedValue
      : layout.relayState.openValue;
    return words;
  }

  encodeTelemetryFrame(): Uint8Array {
    return buildFc03ResponseFrame(this.slaveId, this.toRegisterWords());
  }
}

export interface UsrGatewaySimOptions {
  /** 网关（MQTT 客户端）序列号，方案 A 固定走 gw 命名空间 */
  endpointSn: string;
  mode?: UsrSimMode;
  slaveIds?: number[];
  /** 各从站初始表底 kWh（非易失量），缺省 '0.000' */
  initialTotalKwhBySlave?: Record<number, string>;
  /** 可控时钟，便于确定性测试 */
  clock?: () => number;
}

/**
 * USR-DR512 网关模拟器：维护 01~04 从站群，生成 JSON 包装上行遥测与指令 ACK，
 * 并内置 4 种实验室准入场景。
 */
export class UsrDr512GatewaySimulator {
  readonly endpointSn: string;
  private _mode: UsrSimMode;
  private readonly slaves: Map<number, BreakerSlave>;
  private readonly clock: () => number;
  private lastTickMs: number;

  constructor(options: UsrGatewaySimOptions) {
    this.endpointSn = options.endpointSn;
    this._mode = options.mode ?? 'CHARGING_7KW';
    this.clock = options.clock ?? (() => Date.now());
    this.lastTickMs = this.clock();
    this.slaves = new Map();
    const slaveIds = options.slaveIds ?? [1, 2, 3, 4];
    for (const slaveId of slaveIds) {
      const initial = options.initialTotalKwhBySlave?.[slaveId] ?? '0.000';
      this.slaves.set(slaveId, new BreakerSlave(slaveId, initial, false));
    }
    this.applyMode();
  }

  get mode(): UsrSimMode {
    return this._mode;
  }

  get telemetryTopic(): string {
    return `tdcharge/v1/gw/${this.endpointSn}/up/telemetry`;
  }

  get ackTopic(): string {
    return `tdcharge/v1/gw/${this.endpointSn}/up/ack`;
  }

  get cmdTopic(): string {
    return `tdcharge/v1/gw/${this.endpointSn}/down/cmd`;
  }

  listSlaveIds(): number[] {
    return [...this.slaves.keys()].sort((a, b) => a - b);
  }

  getSlaveSnapshot(slaveId: number): BreakerSlaveSnapshot | null {
    return this.slaves.get(slaveId)?.snapshot() ?? null;
  }

  /** 编码指定从站的 FC03 遥测响应帧（未注册从站返回 null） */
  encodeSlaveFrame(slaveId: number): Uint8Array | null {
    return this.slaves.get(slaveId)?.encodeTelemetryFrame() ?? null;
  }

  setMode(mode: UsrSimMode): void {
    this._mode = mode;
    this.applyMode();
  }

  /** 推进仿真时钟并按模式累积电能（OFFLINE 时不产生任何电气变化） */
  tick(nowMs: number = this.clock()): void {
    const deltaMs = nowMs - this.lastTickMs;
    this.lastTickMs = nowMs;
    if (this._mode === 'OFFLINE' || deltaMs <= 0) return;
    for (const slave of this.slaves.values()) slave.accumulateEnergy(deltaMs);
  }

  /** 掉电重启：表底非易失保持，磁保持继电器按安规要求自锁分闸，不自动重合 */
  simulatePowerLossRestart(): void {
    for (const slave of this.slaves.values()) {
      slave.setRelay(false);
      slave.powerW = 0;
      slave.currentA = 0;
    }
    this._mode = 'POWER_LOSS_RESTART';
    this.lastTickMs = this.clock();
  }

  /** 周期性批量上行（含 01~04 全部在线从站），用于验证多从站路由（T2）；OFFLINE 返回 null */
  buildTelemetryMessage(nowMs: number = this.clock()): SimMessage | null {
    if (this._mode === 'OFFLINE') return null;
    this.tick(nowMs);
    const frames = this.listSlaveIds().map((slaveId) => ({
      slaveId,
      rtu: bytesToHex(this.slaves.get(slaveId)!.encodeTelemetryFrame()),
    }));
    return { topic: this.telemetryTopic, payload: JSON.stringify({ ts: nowMs, frames }) };
  }

  /**
   * 处理网关下行指令：
   * - FC03 读保持寄存器请求 → 返回对应从站的遥测响应
   * - FC05 写单线圈请求 → 翻转磁保持继电器并返回 ACK
   * OFFLINE 模式下不产生任何上行（离线不回 ACK）。
   */
  handleCommand(command: string | Record<string, unknown>, nowMs: number = this.clock()): SimMessage | null {
    if (this._mode === 'OFFLINE') return null;
    const parsed = typeof command === 'string' ? (JSON.parse(command) as Record<string, unknown>) : command;
    const slaveId = Number(parsed.slaveId ?? this.listSlaveIds()[0] ?? 1);

    const rtuHex = typeof parsed.rtu === 'string' ? parsed.rtu : undefined;
    if (rtuHex) {
      const bytes = hexToBytes(rtuHex);
      const functionCode = bytes[1];
      if (functionCode === 0x03) {
        this.tick(nowMs);
        const frame = this.encodeSlaveFrame(slaveId);
        if (!frame) return null;
        return {
          topic: this.telemetryTopic,
          payload: JSON.stringify({ ts: nowMs, frames: [{ slaveId, rtu: bytesToHex(frame) }] }),
        };
      }
      if (functionCode === 0x05) {
        const value = ((bytes[4]! << 8) | bytes[5]!) & 0xffff;
        const closed = value === COIL_CLOSED_VALUE;
        const slave = this.slaves.get(slaveId);
        if (slave) slave.setRelay(closed);
        return {
          topic: this.ackTopic,
          payload: JSON.stringify({
            cmdId: parsed.cmdId,
            slaveId,
            ok: true,
            relayState: closed ? 'CLOSED' : 'OPEN',
            rtu: bytesToHex(bytes),
          }),
        };
      }
      return null;
    }

    const action = parsed.action;
    if (action === 'RELAY_CLOSE' || action === 'RELAY_OPEN') {
      const closed = action === 'RELAY_CLOSE';
      const slave = this.slaves.get(slaveId);
      if (slave) slave.setRelay(closed);
      return {
        topic: this.ackTopic,
        payload: JSON.stringify({
          cmdId: parsed.cmdId,
          slaveId,
          ok: true,
          relayState: closed ? 'CLOSED' : 'OPEN',
        }),
      };
    }
    return null;
  }

  private applyMode(): void {
    for (const slave of this.slaves.values()) {
      switch (this._mode) {
        case 'CHARGING_7KW':
          slave.setRelay(true);
          slave.powerW = 7000;
          slave.currentA = Number(new Decimal(7000).div(slave.voltageV).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toString());
          break;
        case 'UNPLUGGED_0W':
          slave.setRelay(true);
          slave.powerW = 0;
          slave.currentA = 0;
          break;
        case 'POWER_LOSS_RESTART':
        case 'OFFLINE':
          slave.setRelay(false);
          slave.powerW = 0;
          slave.currentA = 0;
          break;
      }
    }
  }
}
