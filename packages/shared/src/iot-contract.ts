import type { DriverType, EndpointMode } from './enums.js';

export interface NormalizedTelemetry {
  endpointSn: string;
  modbusSlaveId: number; // 方案 A 为 1~4，方案 B 固定为 1
  relayState: 'OPEN' | 'CLOSED';
  totalKwh: string; // 定点三位小数字符串，如 "128.450"
  powerW: number;
  voltageV: number;
  currentA: number;
  signalRsrpDbm?: number;
  deviceTimestampMs: number;
  rawFrame: string;
}

export interface CommandAckResult {
  cmdId?: string;
  endpointSn: string;
  slaveId: number;
  ok: boolean;
  relayState?: 'OPEN' | 'CLOSED';
  errorMessage?: string;
}

export interface SwitchPacket {
  topic: string;
  payload: Uint8Array | string;
  qos: 1;
}

export interface IBreakerDriver {
  readonly driverType: DriverType;
  parseTelemetry(topic: string, payload: Uint8Array): NormalizedTelemetry[];
  parseCommandAck(topic: string, payload: Uint8Array): CommandAckResult | null;
  buildSwitchPacket(params: {
    endpointSn: string;
    modbusSlaveId: number;
    action: 'RELAY_CLOSE' | 'RELAY_OPEN';
    cmdId: string;
  }): SwitchPacket;
}

export const MqttTopics = {
  telemetry: (mode: EndpointMode, endpointSn: string) =>
    `tdcharge/v1/${mode}/${endpointSn}/up/telemetry`,
  ack: (mode: EndpointMode, endpointSn: string) =>
    `tdcharge/v1/${mode}/${endpointSn}/up/ack`,
  status: (mode: EndpointMode, endpointSn: string) =>
    `tdcharge/v1/${mode}/${endpointSn}/up/status`,
  cmd: (mode: EndpointMode, endpointSn: string) =>
    `tdcharge/v1/${mode}/${endpointSn}/down/cmd`,
  allUpstreamWildcard: 'tdcharge/v1/+/+/up/#',
} as const;
