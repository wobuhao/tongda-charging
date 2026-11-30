import { describe, expect, it } from 'vitest';
import { Direct4gDeviceSimulator } from './direct-4g-sim.js';
import {
  UsrDr512GatewaySimulator,
  bytesToHex,
  modbusCrc16,
  hexToBytes,
} from './usr-gateway-sim.js';

const HOUR_MS = 3_600_000;
const T0 = 1_700_000_000_000;

describe('Modbus CRC16（与固件/驱动同源实现）', () => {
  it('matches the canonical "123456789" vector 0x4B37', () => {
    const bytes = Uint8Array.from([...'123456789'].map((c) => c.charCodeAt(0)));
    expect(modbusCrc16(bytes)).toBe(0x4b37);
  });
});

describe('UsrDr512GatewaySimulator 固件编码', () => {
  it('encodes the 8-register telemetry block in big-endian / high-word-first order', () => {
    const gateway = new UsrDr512GatewaySimulator({
      endpointSn: 'GW-TD-0001',
      mode: 'CHARGING_7KW',
      slaveIds: [1],
      clock: () => T0,
    });
    gateway.tick(T0 + HOUR_MS);

    const frame = gateway.encodeSlaveFrame(1);
    expect(frame).not.toBeNull();
    const bytes = frame!;
    // 3 字节头 + 16 字节负载 + 2 字节 CRC
    expect(bytes.length).toBe(21);

    const hex = bytesToHex(bytes);
    expect(hex.slice(0, 2)).toBe('01'); // slaveId
    expect(hex.slice(2, 4)).toBe('03'); // FC03
    expect(hex.slice(4, 6)).toBe('10'); // byteCount = 16
    expect(hex.slice(6, 14)).toBe('00001b58'); // totalKwh 7000 * 0.001
    expect(hex.slice(14, 18)).toBe('0898'); // voltage 2200 * 0.1
    expect(hex.slice(18, 22)).toBe('0c6e'); // current 31.82 * 0.01
    expect(hex.slice(22, 30)).toBe('00011170'); // power 70000 * 0.1 (int32)
    expect(hex.slice(30, 34)).toBe('ffb5'); // rsrp -75 (int16 补码)
    expect(hex.slice(34, 38)).toBe('0001'); // relay CLOSED

    // CRC 自洽：低字节在前
    const crc = modbusCrc16(bytes.subarray(0, bytes.length - 2));
    expect(bytes[bytes.length - 2]).toBe(crc & 0xff);
    expect(bytes[bytes.length - 1]).toBe((crc >>> 8) & 0xff);
  });
});

describe('UsrDr512GatewaySimulator 场景 1：7kW 充电表底累加', () => {
  it('accumulates 7.000 kWh over one hour and keeps the relay CLOSED', () => {
    const gateway = new UsrDr512GatewaySimulator({
      endpointSn: 'GW-TD-0001',
      mode: 'CHARGING_7KW',
      clock: () => T0,
    });
    gateway.tick(T0 + HOUR_MS);

    const snap = gateway.getSlaveSnapshot(1);
    expect(snap).not.toBeNull();
    expect(snap!.totalKwh).toBe('7.000');
    expect(snap!.powerW).toBe(7000);
    expect(snap!.relayState).toBe('CLOSED');
    expect(snap!.currentA).toBe(31.82);
  });
});

describe('UsrDr512GatewaySimulator 场景 2：0W 拔枪', () => {
  it('reports zero power and freezes the meter reading', () => {
    const gateway = new UsrDr512GatewaySimulator({
      endpointSn: 'GW-TD-0001',
      mode: 'UNPLUGGED_0W',
      initialTotalKwhBySlave: { 1: '12.500' },
      clock: () => T0,
    });
    gateway.tick(T0 + HOUR_MS);

    const snap = gateway.getSlaveSnapshot(1);
    expect(snap!.powerW).toBe(0);
    expect(snap!.currentA).toBe(0);
    expect(snap!.totalKwh).toBe('12.500');
  });
});

describe('UsrDr512GatewaySimulator 场景 3：掉电重启（T1）', () => {
  it('preserves the non-volatile meter reading and self-locks the relay OPEN', () => {
    const gateway = new UsrDr512GatewaySimulator({
      endpointSn: 'GW-TD-0001',
      mode: 'CHARGING_7KW',
      clock: () => T0,
    });
    gateway.tick(T0 + HOUR_MS);
    expect(gateway.getSlaveSnapshot(1)!.totalKwh).toBe('7.000');

    gateway.simulatePowerLossRestart();

    const afterRestart = gateway.getSlaveSnapshot(1);
    expect(afterRestart!.relayState).toBe('OPEN'); // 安规自锁，不自动重合
    expect(afterRestart!.powerW).toBe(0);
    expect(afterRestart!.totalKwh).toBe('7.000'); // 表底非易失保持

    gateway.tick(T0 + 2 * HOUR_MS);
    expect(gateway.getSlaveSnapshot(1)!.totalKwh).toBe('7.000');
  });
});

describe('UsrDr512GatewaySimulator 场景 4：离线（T1 关联项）', () => {
  it('produces no telemetry and never ACKs commands while offline', () => {
    const gateway = new UsrDr512GatewaySimulator({
      endpointSn: 'GW-TD-0001',
      mode: 'OFFLINE',
      clock: () => T0,
    });
    expect(gateway.buildTelemetryMessage(T0 + HOUR_MS)).toBeNull();
    expect(gateway.handleCommand({ slaveId: 1, rtu: '010300000008' }, T0 + HOUR_MS)).toBeNull();
  });
});

describe('UsrDr512GatewaySimulator 多从站路由（T2）', () => {
  it('batches 01~04 distinct slave frames into a single JSON envelope', () => {
    const gateway = new UsrDr512GatewaySimulator({
      endpointSn: 'GW-TD-0001',
      mode: 'CHARGING_7KW',
      clock: () => T0,
    });
    const message = gateway.buildTelemetryMessage(T0 + HOUR_MS);
    expect(message).not.toBeNull();
    expect(message!.topic).toBe('tdcharge/v1/gw/GW-TD-0001/up/telemetry');

    const envelope = JSON.parse(message!.payload) as { frames: { slaveId: number; rtu: string }[] };
    expect(envelope.frames.map((f) => f.slaveId)).toEqual([1, 2, 3, 4]);
    for (const frame of envelope.frames) {
      expect(frame.rtu.slice(0, 2)).toBe(frame.slaveId.toString(16).padStart(2, '0'));
    }
  });

  it('answers a single-slave FC03 poll with only that slave frame', () => {
    const gateway = new UsrDr512GatewaySimulator({ endpointSn: 'GW-TD-0001', clock: () => T0 });
    const reply = gateway.handleCommand({ slaveId: 3, rtu: '030300000008' }, T0 + 1000);
    expect(reply).not.toBeNull();
    const envelope = JSON.parse(reply!.payload) as { frames: { slaveId: number }[] };
    expect(envelope.frames).toHaveLength(1);
    expect(envelope.frames[0]!.slaveId).toBe(3);
  });
});

describe('UsrDr512GatewaySimulator 指令 ACK', () => {
  it('toggles the magnetic-latch relay on FC05 and echoes an ACK', () => {
    const gateway = new UsrDr512GatewaySimulator({
      endpointSn: 'GW-TD-0001',
      mode: 'CHARGING_7KW',
      clock: () => T0,
    });
    const open = gateway.handleCommand({ cmdId: 'CMD-1', slaveId: 1, rtu: '010500000000' }, T0 + 1000);
    expect(open).not.toBeNull();
    expect(open!.topic).toBe('tdcharge/v1/gw/GW-TD-0001/up/ack');
    const openAck = JSON.parse(open!.payload) as { ok: boolean; relayState: string; cmdId: string };
    expect(openAck).toMatchObject({ ok: true, relayState: 'OPEN', cmdId: 'CMD-1' });
    expect(gateway.getSlaveSnapshot(1)!.relayState).toBe('OPEN');

    const close = gateway.handleCommand({ cmdId: 'CMD-2', slaveId: 1, rtu: '01050000ff00' }, T0 + 2000);
    const closeAck = JSON.parse(close!.payload) as { relayState: string };
    expect(closeAck.relayState).toBe('CLOSED');
    expect(gateway.getSlaveSnapshot(1)!.relayState).toBe('CLOSED');
  });

  it('echoes the request frame so the driver can verify the coil value', () => {
    const gateway = new UsrDr512GatewaySimulator({ endpointSn: 'GW-TD-0001', clock: () => T0 });
    const reply = gateway.handleCommand({ slaveId: 1, rtu: '01050000ff00' }, T0 + 1000);
    const ack = JSON.parse(reply!.payload) as { rtu: string };
    expect(hexToBytes(ack.rtu)[1]).toBe(0x05);
  });
});

describe('Direct4gDeviceSimulator（方案 B）', () => {
  it('accumulates energy and reports a JSON telemetry frame', () => {
    const device = new Direct4gDeviceSimulator({ sn: 'DEV-TD-0001', mode: 'CHARGING_7KW', clock: () => T0 });
    device.tick(T0 + HOUR_MS);
    const message = device.buildTelemetryMessage(T0 + HOUR_MS);
    expect(message!.topic).toBe('tdcharge/v1/dev/DEV-TD-0001/up/telemetry');
    const payload = JSON.parse(message!.payload) as { relay: string; totalKwh: string; powerW: number };
    expect(payload).toMatchObject({ relay: 'CLOSED', totalKwh: '7.000', powerW: 7000 });
  });

  it('keeps the meter reading across a power-loss restart and self-locks OPEN', () => {
    const device = new Direct4gDeviceSimulator({ sn: 'DEV-TD-0001', mode: 'CHARGING_7KW', clock: () => T0 });
    device.tick(T0 + HOUR_MS);
    device.simulatePowerLossRestart();
    const snap = device.snapshot();
    expect(snap.relay).toBe('OPEN');
    expect(snap.totalKwh).toBe('7.000');
  });

  it('stays silent when offline', () => {
    const device = new Direct4gDeviceSimulator({ sn: 'DEV-TD-0001', mode: 'OFFLINE', clock: () => T0 });
    expect(device.buildTelemetryMessage(T0 + HOUR_MS)).toBeNull();
    expect(device.handleCommand({ action: 'RELAY_CLOSE' })).toBeNull();
  });

  it('ACKs relay commands with the resulting relay state', () => {
    const device = new Direct4gDeviceSimulator({ sn: 'DEV-TD-0001', mode: 'UNPLUGGED_0W', clock: () => T0 });
    const reply = device.handleCommand({ cmdId: 'CMD-9', action: 'RELAY_CLOSE' });
    expect(reply!.topic).toBe('tdcharge/v1/dev/DEV-TD-0001/up/ack');
    const ack = JSON.parse(reply!.payload) as { ok: boolean; relay: string };
    expect(ack).toMatchObject({ ok: true, relay: 'CLOSED' });
  });
});
