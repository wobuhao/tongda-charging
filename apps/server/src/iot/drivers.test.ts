import { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import {
  Direct4gJsonDriver,
  DriverRegistry,
  UsrDr512ModbusDriver,
  buildReadHoldingRegistersRequest,
  buildRtuFrame,
  buildWriteSingleCoilRequest,
  bytesToHex,
  decodeRtuFrames,
  hexToBytes,
  loadModbusRegisterMap,
  modbusCrc16,
  parseModbusRegisterMap,
} from './index.js';

const GW_SN = 'GW-TEST-01';
const TELEMETRY_TOPIC = `tdcharge/v1/gw/${GW_SN}/up/telemetry`;
const ACK_TOPIC = `tdcharge/v1/gw/${GW_SN}/up/ack`;

const encoder = new TextEncoder();

interface BreakerRegisterInput {
  totalKwh: string;
  voltageV: number;
  currentA: number;
  powerW: number;
  rsrpDbm: number;
  relayClosed: boolean;
}

function uint32Words(value: number): [number, number] {
  const rounded = Math.round(value);
  return [(rounded >>> 16) & 0xffff, rounded & 0xffff];
}

/** 依据外置点表块 [0..8) 生成一台从站断路器的 FC03 响应寄存器序列 */
function breakerRegisters(input: BreakerRegisterInput): number[] {
  const [kwhHigh, kwhLow] = uint32Words(new Decimal(input.totalKwh).mul(1000).toNumber());
  const [powerHigh, powerLow] = uint32Words(input.powerW * 10);
  return [
    kwhHigh,
    kwhLow,
    Math.round(input.voltageV * 10) & 0xffff,
    Math.round(input.currentA * 100) & 0xffff,
    powerHigh,
    powerLow,
    input.rsrpDbm & 0xffff,
    input.relayClosed ? 1 : 0,
  ];
}

/** 生成 Modbus FC03 读保持寄存器响应帧 */
function buildReadResponse(slaveId: number, registers: number[]): Uint8Array {
  const pdu = [slaveId, 3, registers.length * 2];
  for (const register of registers) pdu.push((register >>> 8) & 0xff, register & 0xff);
  return buildRtuFrame(pdu);
}

function telemetryEnvelope(frames: { slaveId: number; rtu: string }[], ts: number): Uint8Array {
  return encoder.encode(JSON.stringify({ ts, frames }));
}

function defaultBreaker(overrides: Partial<BreakerRegisterInput> = {}): BreakerRegisterInput {
  return {
    totalKwh: '128.450',
    voltageV: 220.5,
    currentA: 31.8,
    powerW: 7000,
    rsrpDbm: -75,
    relayClosed: false,
    ...overrides,
  };
}

describe('modbusCrc16', () => {
  it('matches the CRC-16/MODBUS reference check value for "123456789"', () => {
    expect(modbusCrc16(encoder.encode('123456789'))).toBe(0x4b37);
  });

  it('round-trips through buildRtuFrame + decodeRtuFrames without CRC errors', () => {
    const frame = buildReadResponse(1, [0x0001, 0xf5c2]);
    const [decoded] = decodeRtuFrames(frame);
    expect(decoded?.crcOk).toBe(true);
    expect(decoded?.slaveId).toBe(1);
    expect(decoded?.functionCode).toBe(3);
  });

  it('rejects a frame whose CRC byte has been corrupted', () => {
    const frame = buildReadResponse(2, [0x0001, 0xf5c2]);
    const corrupted = Uint8Array.from(frame);
    corrupted[corrupted.length - 1] = corrupted[corrupted.length - 1]! ^ 0xff;
    const [decoded] = decodeRtuFrames(corrupted);
    expect(decoded?.crcOk).toBe(false);
  });
});

describe('UsrDr512ModbusDriver / 外置点表', () => {
  it('loads and validates the external modbus-register-map.json point table', () => {
    const map = loadModbusRegisterMap();
    expect(map.deviceModel.length).toBeGreaterThan(0);
    expect(map.slaveIdRange).toEqual({ min: 1, max: 4 });
    expect(map.telemetry.totalKwh.registerCount).toBe(2);
    expect(map.control.relayCoil.closedValue).toBe(0xff00);
  });

  it('rejects a malformed point table', () => {
    expect(() => parseModbusRegisterMap({ deviceModel: 'x' })).toThrow();
  });

  it('builds an FC03 polling request covering the whole telemetry block', () => {
    const driver = new UsrDr512ModbusDriver({ registerMap: loadModbusRegisterMap() });
    const packet = driver.buildTelemetryPollRequest(GW_SN, 3);
    expect(packet.topic).toBe(`tdcharge/v1/gw/${GW_SN}/down/cmd`);
    const envelope = JSON.parse(packet.payload as string) as { slaveId: number; rtu: string };
    expect(envelope.slaveId).toBe(3);
    // FC03 请求帧与响应帧长度语义不同，这里直接比对原始 RTU 字节
    expect(Array.from(hexToBytes(envelope.rtu))).toEqual(Array.from(buildReadHoldingRegistersRequest(3, 0, 8)));
  });
});

describe('UsrDr512ModbusDriver.parseTelemetry', () => {
  const driver = new UsrDr512ModbusDriver({ registerMap: loadModbusRegisterMap() });

  it('parses a JSON-wrapped multi-slave telemetry payload', () => {
    const payload = telemetryEnvelope(
      [
        { slaveId: 1, rtu: bytesToHex(buildReadResponse(1, breakerRegisters(defaultBreaker()))) },
        {
          slaveId: 4,
          rtu: bytesToHex(
            buildReadResponse(4, breakerRegisters(defaultBreaker({ totalKwh: '0.000', powerW: 0, relayClosed: true })))
          ),
        },
      ],
      1_700_000_000_000
    );

    const result = driver.parseTelemetry(TELEMETRY_TOPIC, payload);
    expect(result).toHaveLength(2);

    expect(result[0]).toMatchObject({
      endpointSn: GW_SN,
      modbusSlaveId: 1,
      relayState: 'OPEN',
      totalKwh: '128.450',
      powerW: 7000,
      voltageV: 220.5,
      currentA: 31.8,
      signalRsrpDbm: -75,
      deviceTimestampMs: 1_700_000_000_000,
    });
    expect(result[1]).toMatchObject({ modbusSlaveId: 4, relayState: 'CLOSED', totalKwh: '0.000' });
  });

  it('parses a raw passthrough payload carrying 01~04 concatenated frames', () => {
    const registers = [1, 2, 3, 4].map((slaveId) =>
      breakerRegisters(defaultBreaker({ totalKwh: `${slaveId}.000`, relayClosed: slaveId % 2 === 0 }))
    );
    const merged = new Uint8Array(
      registers.reduce<number[]>((acc, regs, index) => [...acc, ...buildReadResponse(index + 1, regs)], [])
    );
    const result = driver.parseTelemetry(TELEMETRY_TOPIC, merged);
    expect(result.map((item) => item.modbusSlaveId)).toEqual([1, 2, 3, 4]);
    expect(result.map((item) => item.totalKwh)).toEqual(['1.000', '2.000', '3.000', '4.000']);
    expect(result.map((item) => item.relayState)).toEqual(['OPEN', 'CLOSED', 'OPEN', 'CLOSED']);
  });

  it('drops corrupt frames and out-of-range slave ids', () => {
    const good = buildReadResponse(1, breakerRegisters(defaultBreaker()));
    const corrupt = buildReadResponse(2, breakerRegisters(defaultBreaker()));
    corrupt[corrupt.length - 1] = corrupt[corrupt.length - 1]! ^ 0xff;
    const payload = telemetryEnvelope(
      [
        { slaveId: 1, rtu: bytesToHex(good) },
        { slaveId: 2, rtu: bytesToHex(corrupt) },
        { slaveId: 9, rtu: bytesToHex(buildReadResponse(9, breakerRegisters(defaultBreaker()))) },
      ],
      1_700_000_000_000
    );
    const result = driver.parseTelemetry(TELEMETRY_TOPIC, payload);
    expect(result).toHaveLength(1);
    expect(result[0]?.modbusSlaveId).toBe(1);
  });

  it('ignores topics outside the scheme-A gw telemetry namespace', () => {
    const payload = telemetryEnvelope(
      [{ slaveId: 1, rtu: bytesToHex(buildReadResponse(1, breakerRegisters(defaultBreaker()))) }],
      1_700_000_000_000
    );
    expect(driver.parseTelemetry(`tdcharge/v1/dev/${GW_SN}/up/telemetry`, payload)).toEqual([]);
  });
});

describe('UsrDr512ModbusDriver 合分闸报文与回执', () => {
  const driver = new UsrDr512ModbusDriver({ registerMap: loadModbusRegisterMap() });

  it('builds a JSON-wrapped FC05 coil packet that decodes back to 0xFF00 / 0x0000', () => {
    const close = driver.buildSwitchPacket({
      endpointSn: GW_SN,
      modbusSlaveId: 2,
      action: 'RELAY_CLOSE',
      cmdId: 'CMD-CLOSE-1',
    });
    expect(close.qos).toBe(1);
    expect(close.topic).toBe(`tdcharge/v1/gw/${GW_SN}/down/cmd`);
    const closeEnvelope = JSON.parse(close.payload as string) as { cmdId: string; rtu: string };
    expect(closeEnvelope.cmdId).toBe('CMD-CLOSE-1');
    const [closeFrame] = decodeRtuFrames(hexToBytes(closeEnvelope.rtu));
    expect(closeFrame?.crcOk).toBe(true);
    expect(Array.from(closeFrame!.data)).toEqual([0, 0, 0xff, 0x00]);

    const open = driver.buildSwitchPacket({
      endpointSn: GW_SN,
      modbusSlaveId: 2,
      action: 'RELAY_OPEN',
      cmdId: 'CMD-OPEN-1',
    });
    const openEnvelope = JSON.parse(open.payload as string) as { rtu: string };
    const [openFrame] = decodeRtuFrames(hexToBytes(openEnvelope.rtu));
    expect(Array.from(openFrame!.data)).toEqual([0, 0, 0x00, 0x00]);
  });

  it('parses a raw FC05 echo ack into a CLOSED relay result', () => {
    const echo = buildWriteSingleCoilRequest(3, 0, true);
    const ack = driver.parseCommandAck(ACK_TOPIC, echo);
    expect(ack).toMatchObject({ endpointSn: GW_SN, slaveId: 3, ok: true, relayState: 'CLOSED' });
  });

  it('preserves cmdId when the ack is a JSON envelope with an embedded rtu echo', () => {
    const echo = buildWriteSingleCoilRequest(4, 0, false);
    const ack = driver.parseCommandAck(
      ACK_TOPIC,
      encoder.encode(JSON.stringify({ cmdId: 'CMD-9', slaveId: 4, rtu: bytesToHex(echo) }))
    );
    expect(ack).toMatchObject({ cmdId: 'CMD-9', slaveId: 4, ok: true, relayState: 'OPEN' });
  });

  it('parses a JSON ack envelope without an rtu echo', () => {
    const ack = driver.parseCommandAck(
      ACK_TOPIC,
      encoder.encode(JSON.stringify({ cmdId: 'CMD-10', slaveId: 1, ok: true, relayState: 'CLOSED' }))
    );
    expect(ack).toMatchObject({ cmdId: 'CMD-10', slaveId: 1, ok: true, relayState: 'CLOSED' });
  });
});

describe('Direct4gJsonDriver（方案 B 预留）', () => {
  const driver = new Direct4gJsonDriver();
  const devSn = 'DEV-SN-01';

  it('parses scheme-B direct 4G JSON telemetry', () => {
    const payload = encoder.encode(
      JSON.stringify({
        sn: devSn,
        ts: 1_700_000_000_000,
        relay: 'CLOSED',
        totalKwh: '12.345',
        powerW: 7000,
        voltageV: 220.5,
        currentA: 31.8,
        rsrp: -75,
      })
    );
    const result = driver.parseTelemetry(`tdcharge/v1/dev/${devSn}/up/telemetry`, payload);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      endpointSn: devSn,
      modbusSlaveId: 1,
      relayState: 'CLOSED',
      totalKwh: '12.345',
      powerW: 7000,
      signalRsrpDbm: -75,
      deviceTimestampMs: 1_700_000_000_000,
    });
  });

  it('builds a JSON command and parses its JSON ack', () => {
    const packet = driver.buildSwitchPacket({
      endpointSn: devSn,
      modbusSlaveId: 1,
      action: 'RELAY_CLOSE',
      cmdId: 'CMD-DEV-1',
    });
    expect(packet.topic).toBe(`tdcharge/v1/dev/${devSn}/down/cmd`);
    expect(JSON.parse(packet.payload as string)).toMatchObject({ cmdId: 'CMD-DEV-1', action: 'RELAY_CLOSE' });

    const ack = driver.parseCommandAck(
      `tdcharge/v1/dev/${devSn}/up/ack`,
      encoder.encode(JSON.stringify({ cmdId: 'CMD-DEV-1', ok: true, relay: 'CLOSED' }))
    );
    expect(ack).toMatchObject({ cmdId: 'CMD-DEV-1', slaveId: 1, ok: true, relayState: 'CLOSED' });
  });
});

describe('DriverRegistry', () => {
  it('registers both driver types by default and resolves them', () => {
    const registry = DriverRegistry.withDefaults();
    expect(registry.list().sort()).toEqual(['DIRECT_4G_JSON', 'USR_MODBUS_MQTT']);
    expect(registry.resolve('USR_MODBUS_MQTT').driverType).toBe('USR_MODBUS_MQTT');
    expect(registry.resolve('DIRECT_4G_JSON').driverType).toBe('DIRECT_4G_JSON');
  });

  it('throws on an unregistered driver type', () => {
    const registry = new DriverRegistry();
    expect(() => registry.resolve('USR_MODBUS_MQTT')).toThrow(/未注册/);
  });
});
