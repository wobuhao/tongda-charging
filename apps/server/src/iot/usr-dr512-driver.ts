import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import {
  MqttTopics,
  type CommandAckResult,
  type DriverType,
  type EndpointMode,
  type IBreakerDriver,
  type NormalizedTelemetry,
  type SwitchPacket,
} from '@tdcharge/shared';

type BreakerRelayState = 'OPEN' | 'CLOSED';

/** 外置点表默认落盘位置：apps/server/config/modbus-register-map.json（src/ 与 dist/ 层级一致，均可正确定位） */
export const MODBUS_REGISTER_MAP_URL = new URL('../../config/modbus-register-map.json', import.meta.url);

const RegisterFieldSchema = z.object({
  functionCode: z.number().int().min(1).max(6),
  startAddress: z.number().int().min(0),
  registerCount: z.number().int().min(1).max(4),
  dataType: z.enum(['uint16', 'int16', 'uint32', 'int32']),
  scale: z.number().positive(),
  unit: z.string().min(1),
  decimals: z.number().int().min(0).max(4).default(3),
  nonVolatile: z.boolean().optional(),
  description: z.string().optional(),
});

const ModbusRegisterMapSchema = z.object({
  schemaVersion: z.number().int().min(1),
  deviceModel: z.string().min(1),
  description: z.string().optional(),
  slaveIdRange: z.object({ min: z.number().int().min(1), max: z.number().int().max(247) }),
  protocol: z.object({
    functionCodes: z.object({
      readHolding: z.number().int(),
      writeSingleCoil: z.number().int(),
      writeSingleRegister: z.number().int(),
    }),
    byteOrder: z.enum(['BIG_ENDIAN', 'LITTLE_ENDIAN']),
    wordOrder: z.enum(['HIGH_WORD_FIRST', 'LOW_WORD_FIRST']),
    crc16: z.object({
      algorithm: z.literal('MODBUS'),
      polynomial: z.number().int(),
      initValue: z.number().int(),
      byteOrder: z.enum(['LITTLE_ENDIAN', 'BIG_ENDIAN']),
    }),
  }),
  telemetry: z.object({
    totalKwh: RegisterFieldSchema,
    voltageV: RegisterFieldSchema,
    currentA: RegisterFieldSchema,
    powerW: RegisterFieldSchema,
    signalRsrpDbm: RegisterFieldSchema.optional(),
  }),
  control: z.object({
    relayState: z.object({
      functionCode: z.number().int(),
      startAddress: z.number().int().min(0),
      registerCount: z.number().int().min(1),
      dataType: z.enum(['uint16', 'int16', 'uint32', 'int32']),
      closedValue: z.number().int(),
      openValue: z.number().int(),
    }),
    relayCoil: z.object({
      functionCode: z.number().int(),
      address: z.number().int().min(0),
      closedValue: z.number().int(),
      openValue: z.number().int(),
    }),
  }),
});

export type ModbusRegisterField = z.infer<typeof RegisterFieldSchema>;
export type ModbusRegisterMap = z.infer<typeof ModbusRegisterMapSchema>;

/** 校验并标准化外置点表（缺失字段、非法枚举一律快速失败） */
export function parseModbusRegisterMap(raw: unknown): ModbusRegisterMap {
  return ModbusRegisterMapSchema.parse(raw);
}

/** 加载外置点表：优先入参路径，其次环境变量，最后回落仓库内置点表 */
export function loadModbusRegisterMap(configPath?: string | URL): ModbusRegisterMap {
  const target =
    configPath ?? process.env.TDCHARGE_MODBUS_REGISTER_MAP ?? fileURLToPath(MODBUS_REGISTER_MAP_URL);
  const raw: unknown = JSON.parse(readFileSync(target, 'utf8'));
  return parseModbusRegisterMap(raw);
}

/** 标准 Modbus CRC16（多项式 0xA001 反射，初值 0xFFFF，无最终异或） */
export function modbusCrc16(bytes: Uint8Array, polynomial = 0xa001, initValue = 0xffff): number {
  let crc = initValue & 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i]!;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x0001) !== 0) {
        crc = (crc >>> 1) ^ polynomial;
      } else {
        crc >>>= 1;
      }
    }
  }
  return crc & 0xffff;
}

/** 为 PDU 追加小端序 CRC16，得到完整 Modbus-RTU 帧 */
export function buildRtuFrame(pdu: ArrayLike<number>, byteOrder: 'LITTLE_ENDIAN' | 'BIG_ENDIAN' = 'LITTLE_ENDIAN'): Uint8Array {
  const body = Uint8Array.from(pdu);
  const crc = modbusCrc16(body);
  const frame = new Uint8Array(body.length + 2);
  frame.set(body, 0);
  if (byteOrder === 'LITTLE_ENDIAN') {
    frame[body.length] = crc & 0xff;
    frame[body.length + 1] = (crc >>> 8) & 0xff;
  } else {
    frame[body.length] = (crc >>> 8) & 0xff;
    frame[body.length + 1] = crc & 0xff;
  }
  return frame;
}

function isException(functionCode: number): boolean {
  return (functionCode & 0x80) !== 0;
}

function verifyRtuFrame(frame: Uint8Array, byteOrder: 'LITTLE_ENDIAN' | 'BIG_ENDIAN'): boolean {
  if (frame.length < 4) return false;
  const body = frame.subarray(0, frame.length - 2);
  const expected = modbusCrc16(body);
  const tail0 = frame[frame.length - 2]!;
  const tail1 = frame[frame.length - 1]!;
  const actual = byteOrder === 'LITTLE_ENDIAN' ? ((tail1 << 8) | tail0) >>> 0 : ((tail0 << 8) | tail1) >>> 0;
  return (actual & 0xffff) === expected;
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

export interface DecodedRtuFrame {
  slaveId: number;
  functionCode: number;
  isException: boolean;
  /** 功能码之后、CRC 之前的负载字节 */
  data: Uint8Array;
  crcOk: boolean;
  raw: Uint8Array;
}

/**
 * 从拼接/透传的字节流中按 Modbus-RTU 上行帧长规则切分出所有完整帧。
 * FC03/FC04 按「响应帧」语义解析（第 3 字节为字节数）；FC05/FC06/FC15/FC16 请求与响应等长，可直接复用。
 * 无法确定长度的残帧直接丢弃，保证坏帧不会污染后续解析。
 */
export function decodeRtuFrames(
  bytes: Uint8Array,
  crcByteOrder: 'LITTLE_ENDIAN' | 'BIG_ENDIAN' = 'LITTLE_ENDIAN'
): DecodedRtuFrame[] {
  const frames: DecodedRtuFrame[] = [];
  let cursor = 0;
  while (cursor + 4 <= bytes.length) {
    const slaveId = bytes[cursor]!;
    const functionCode = bytes[cursor + 1]!;
    let frameLength: number;
    if (isException(functionCode)) {
      frameLength = 5;
    } else if (functionCode === 3 || functionCode === 4) {
      frameLength = 3 + (bytes[cursor + 2] ?? 0) + 2;
    } else if (functionCode === 5 || functionCode === 6 || functionCode === 15 || functionCode === 16) {
      frameLength = 8;
    } else {
      break;
    }
    if (cursor + frameLength > bytes.length) break;
    const raw = Uint8Array.from(bytes.subarray(cursor, cursor + frameLength));
    // FC03/FC04 响应帧第 3 字节为字节数，负载需再后移 1 字节；其余功能码负载紧随功能码
    const dataStart = !isException(functionCode) && (functionCode === 3 || functionCode === 4) ? 3 : 2;
    frames.push({
      slaveId,
      functionCode,
      isException: isException(functionCode),
      data: raw.subarray(dataStart, frameLength - 2),
      crcOk: verifyRtuFrame(raw, crcByteOrder),
      raw,
    });
    cursor += frameLength;
  }
  return frames;
}

/** FC03：读保持寄存器请求（8 字节） */
export function buildReadHoldingRegistersRequest(
  slaveId: number,
  startAddress: number,
  registerCount: number,
  functionCode = 3
): Uint8Array {
  return buildRtuFrame([
    slaveId & 0xff,
    functionCode & 0xff,
    (startAddress >>> 8) & 0xff,
    startAddress & 0xff,
    (registerCount >>> 8) & 0xff,
    registerCount & 0xff,
  ]);
}

/** FC05：写单线圈请求（8 字节），0xFF00 合闸 / 0x0000 分闸 */
export function buildWriteSingleCoilRequest(
  slaveId: number,
  address: number,
  closed: boolean,
  closedValue = 0xff00,
  openValue = 0x0000
): Uint8Array {
  const value = closed ? closedValue : openValue;
  return buildRtuFrame([
    slaveId & 0xff,
    5,
    (address >>> 8) & 0xff,
    address & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ]);
}

interface UpstreamTopic {
  mode: EndpointMode;
  endpointSn: string;
  suffix: 'telemetry' | 'ack' | 'status';
}

const UPSTREAM_TOPIC_RE = /^tdcharge\/v1\/(gw|dev)\/([^/]+)\/up\/(telemetry|ack|status)$/;

function parseUpstreamTopic(topic: string): UpstreamTopic | null {
  const matched = UPSTREAM_TOPIC_RE.exec(topic);
  if (!matched) return null;
  return {
    mode: matched[1] as EndpointMode,
    endpointSn: matched[2]!,
    suffix: matched[3] as UpstreamTopic['suffix'],
  };
}

interface RawValueField {
  startAddress: number;
  registerCount: number;
  dataType: 'uint16' | 'int16' | 'uint32' | 'int32';
  scale: number;
  decimals: number;
}

function readRawRegisterValue(
  data: Uint8Array,
  blockStart: number,
  field: RawValueField,
  byteOrder: 'BIG_ENDIAN' | 'LITTLE_ENDIAN',
  wordOrder: 'HIGH_WORD_FIRST' | 'LOW_WORD_FIRST'
): number {
  const words: number[] = [];
  for (let w = 0; w < field.registerCount; w++) {
    const offset = (field.startAddress - blockStart + w) * 2;
    const high = data[offset]!;
    const low = data[offset + 1]!;
    words.push(byteOrder === 'BIG_ENDIAN' ? (high << 8) | low : (low << 8) | high);
  }
  const ordered = wordOrder === 'HIGH_WORD_FIRST' ? words : [...words].reverse();
  let value = 0;
  for (const word of ordered) value = value * 65536 + word;
  if (field.registerCount === 1) {
    if (field.dataType === 'int16' && value >= 0x8000) value -= 0x10000;
  } else if (field.dataType === 'int32' && value >= 0x80000000) {
    value -= 0x100000000;
  }
  return value;
}

function scaledString(value: number, field: RawValueField): string {
  return new Decimal(value).mul(field.scale).toDecimalPlaces(field.decimals, Decimal.ROUND_HALF_UP).toFixed(field.decimals);
}

function scaledNumber(value: number, field: RawValueField): number {
  return Number(scaledString(value, field));
}

export interface UsrDr512DriverOptions {
  /** 外置点表；缺省时读取 apps/server/config/modbus-register-map.json */
  registerMap?: ModbusRegisterMap;
  /** 方案 A 归入 gw 命名空间；如需压测复用到 dev 可显式覆盖 */
  endpointMode?: EndpointMode;
}

interface UsrTelemetryEnvelope {
  ts?: number;
  frames?: { slaveId?: number; rtu?: string }[];
}

interface UsrAckEnvelope {
  cmdId?: string;
  slaveId?: number;
  ok?: boolean;
  relayState?: BreakerRelayState;
  rtu?: string;
}

/**
 * 方案 A：有人 USR-DR512 4G Cat.1 网关下挂 01~04 号 RS485 智能计量断路器驱动。
 * 兼容网关「JSON 包装上报」与「Modbus-RTU over MQTT 透传上报」两种工作模式。
 */
export class UsrDr512ModbusDriver implements IBreakerDriver {
  readonly driverType: DriverType = 'USR_MODBUS_MQTT';

  private readonly map: ModbusRegisterMap;
  private readonly endpointMode: EndpointMode;
  private readonly telemetryBlockStart: number;
  private readonly telemetryBlockCount: number;

  constructor(options: UsrDr512DriverOptions = {}) {
    this.map = options.registerMap ?? loadModbusRegisterMap();
    this.endpointMode = options.endpointMode ?? 'gw';

    const fields = Object.values(this.map.telemetry).filter((f): f is ModbusRegisterField => f !== undefined);
    const addresses = [this.map.control.relayState.startAddress, ...fields.map((f) => f.startAddress)];
    const ends = [this.map.control.relayState.startAddress + this.map.control.relayState.registerCount, ...fields.map((f) => f.startAddress + f.registerCount)];
    this.telemetryBlockStart = Math.min(...addresses);
    this.telemetryBlockCount = Math.max(...ends) - this.telemetryBlockStart;
  }

  get registerMap(): ModbusRegisterMap {
    return this.map;
  }

  /** 构造轮询 01~04 多从站电参量的 FC03 请求下发报文 */
  buildTelemetryPollRequest(endpointSn: string, modbusSlaveId: number): SwitchPacket {
    const frame = buildReadHoldingRegistersRequest(
      modbusSlaveId,
      this.telemetryBlockStart,
      this.telemetryBlockCount,
      this.map.protocol.functionCodes.readHolding
    );
    return {
      topic: MqttTopics.cmd(this.endpointMode, endpointSn),
      payload: JSON.stringify({ slaveId: modbusSlaveId, rtu: bytesToHex(frame) }),
      qos: 1,
    };
  }

  parseTelemetry(topic: string, payload: Uint8Array): NormalizedTelemetry[] {
    const parsedTopic = parseUpstreamTopic(topic);
    if (!parsedTopic || parsedTopic.suffix !== 'telemetry') return [];
    if (parsedTopic.mode !== this.endpointMode) return [];

    const text = new TextDecoder().decode(payload).trim();
    let envelopeTs: number | undefined;
    let streams: Uint8Array[];

    if (text.startsWith('{')) {
      let envelope: UsrTelemetryEnvelope;
      try {
        envelope = JSON.parse(text) as UsrTelemetryEnvelope;
      } catch {
        return [];
      }
      envelopeTs = typeof envelope.ts === 'number' ? envelope.ts : undefined;
      streams = [];
      for (const entry of envelope.frames ?? []) {
        if (typeof entry?.rtu !== 'string') continue;
        try {
          streams.push(hexToBytes(entry.rtu));
        } catch {
          // 单帧损坏不影响其它从站
        }
      }
    } else {
      streams = [payload];
    }

    const deviceTimestampMs = envelopeTs ?? Date.now();
    const result: NormalizedTelemetry[] = [];
    for (const stream of streams) {
      for (const frame of decodeRtuFrames(stream, this.map.protocol.crc16.byteOrder)) {
        if (!frame.crcOk || frame.isException) continue;
        if (!this.withinSlaveRange(frame.slaveId)) continue;
        const telemetry = this.normalizeFrame(parsedTopic.endpointSn, frame, deviceTimestampMs);
        if (telemetry) result.push(telemetry);
      }
    }
    return result;
  }

  parseCommandAck(topic: string, payload: Uint8Array): CommandAckResult | null {
    const parsedTopic = parseUpstreamTopic(topic);
    if (!parsedTopic || parsedTopic.suffix !== 'ack') return null;
    if (parsedTopic.mode !== this.endpointMode) return null;

    const text = new TextDecoder().decode(payload).trim();
    if (text.startsWith('{')) {
      let envelope: UsrAckEnvelope;
      try {
        envelope = JSON.parse(text) as UsrAckEnvelope;
      } catch {
        return null;
      }
      if (typeof envelope.rtu === 'string') {
        const raw = this.parseRawAck(parsedTopic.endpointSn, safeHex(envelope.rtu), envelope.cmdId);
        if (raw) return raw;
      }
      const slaveId = envelope.slaveId ?? this.map.slaveIdRange.min;
      return {
        cmdId: envelope.cmdId,
        endpointSn: parsedTopic.endpointSn,
        slaveId,
        ok: envelope.ok === true,
        relayState: envelope.relayState,
      };
    }
    return this.parseRawAck(parsedTopic.endpointSn, payload, undefined);
  }

  buildSwitchPacket(params: {
    endpointSn: string;
    modbusSlaveId: number;
    action: 'RELAY_CLOSE' | 'RELAY_OPEN';
    cmdId: string;
  }): SwitchPacket {
    const closed = params.action === 'RELAY_CLOSE';
    const frame = buildWriteSingleCoilRequest(
      params.modbusSlaveId,
      this.map.control.relayCoil.address,
      closed,
      this.map.control.relayCoil.closedValue,
      this.map.control.relayCoil.openValue
    );
    return {
      topic: MqttTopics.cmd(this.endpointMode, params.endpointSn),
      payload: JSON.stringify({
        cmdId: params.cmdId,
        slaveId: params.modbusSlaveId,
        action: params.action,
        rtu: bytesToHex(frame),
      }),
      qos: 1,
    };
  }

  private withinSlaveRange(slaveId: number): boolean {
    return slaveId >= this.map.slaveIdRange.min && slaveId <= this.map.slaveIdRange.max;
  }

  private normalizeFrame(
    endpointSn: string,
    frame: DecodedRtuFrame,
    deviceTimestampMs: number
  ): NormalizedTelemetry | null {
    if (frame.functionCode !== this.map.protocol.functionCodes.readHolding) return null;
    if (frame.data.length < this.telemetryBlockCount * 2) return null;

    const { byteOrder, wordOrder } = this.map.protocol;
    const field = (f: ModbusRegisterField): RawValueField => ({
      startAddress: f.startAddress,
      registerCount: f.registerCount,
      dataType: f.dataType,
      scale: f.scale,
      decimals: f.decimals,
    });

    const totalKwhField = this.map.telemetry.totalKwh;
    const totalKwh = scaledString(
      readRawRegisterValue(frame.data, this.telemetryBlockStart, field(totalKwhField), byteOrder, wordOrder),
      field(totalKwhField)
    );
    const voltageField = this.map.telemetry.voltageV;
    const voltageV = scaledNumber(
      readRawRegisterValue(frame.data, this.telemetryBlockStart, field(voltageField), byteOrder, wordOrder),
      field(voltageField)
    );
    const currentField = this.map.telemetry.currentA;
    const currentA = scaledNumber(
      readRawRegisterValue(frame.data, this.telemetryBlockStart, field(currentField), byteOrder, wordOrder),
      field(currentField)
    );
    const powerField = this.map.telemetry.powerW;
    const powerW = scaledNumber(
      readRawRegisterValue(frame.data, this.telemetryBlockStart, field(powerField), byteOrder, wordOrder),
      field(powerField)
    );

    let signalRsrpDbm: number | undefined;
    const rsrpField = this.map.telemetry.signalRsrpDbm;
    if (rsrpField) {
      signalRsrpDbm = scaledNumber(
        readRawRegisterValue(frame.data, this.telemetryBlockStart, field(rsrpField), byteOrder, wordOrder),
        field(rsrpField)
      );
    }

    const relayField = this.map.control.relayState;
    const relayRaw = readRawRegisterValue(
      frame.data,
      this.telemetryBlockStart,
      { startAddress: relayField.startAddress, registerCount: relayField.registerCount, dataType: relayField.dataType, scale: 1, decimals: 0 },
      byteOrder,
      wordOrder
    );
    const relayState: BreakerRelayState = relayRaw === relayField.closedValue ? 'CLOSED' : 'OPEN';

    return {
      endpointSn,
      modbusSlaveId: frame.slaveId,
      relayState,
      totalKwh,
      powerW,
      voltageV,
      currentA,
      signalRsrpDbm,
      deviceTimestampMs,
      rawFrame: bytesToHex(frame.raw),
    };
  }

  private parseRawAck(endpointSn: string, payload: Uint8Array, cmdId: string | undefined): CommandAckResult | null {
    const [frame] = decodeRtuFrames(payload, this.map.protocol.crc16.byteOrder);
    if (!frame) return null;
    const coil = this.map.control.relayCoil;
    let relayState: BreakerRelayState | undefined;
    if (frame.functionCode === this.map.protocol.functionCodes.writeSingleCoil && frame.data.length >= 4) {
      const value = (frame.data[2]! << 8) | frame.data[3]!;
      relayState = value === coil.closedValue ? 'CLOSED' : 'OPEN';
    }
    return {
      cmdId,
      endpointSn,
      slaveId: frame.slaveId,
      ok: frame.crcOk,
      relayState,
    };
  }
}

function safeHex(hex: string): Uint8Array {
  try {
    return hexToBytes(hex);
  } catch {
    return new Uint8Array(0);
  }
}
