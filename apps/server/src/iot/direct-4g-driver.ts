import { Decimal } from 'decimal.js';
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

/** 方案 B：4G Cat.1 直连断路器上报的自定义 JSON 遥测帧 */
export interface Direct4gTelemetryPayload {
  sn?: string;
  ts?: number;
  relay?: BreakerRelayState | 'UNKNOWN' | string;
  totalKwh?: string | number;
  powerW?: number;
  voltageV?: number;
  currentA?: number;
  rsrp?: number;
}

export interface Direct4gAckPayload {
  cmdId?: string;
  slaveId?: number;
  ok?: boolean;
  relay?: BreakerRelayState | string;
  relayState?: BreakerRelayState | string;
  errorMessage?: string;
}

export interface Direct4gDriverOptions {
  endpointMode?: EndpointMode;
}

/**
 * 方案 B：单桩内置 4G 模组直连 EMQX 的 JSON 断路器驱动（架构零返工预留位）。
 * 上层核心服务通过 `chargers.driver_type` 自动分发，无需感知通信细节差异。
 */
export class Direct4gJsonDriver implements IBreakerDriver {
  readonly driverType: DriverType = 'DIRECT_4G_JSON';

  private readonly endpointMode: EndpointMode;

  constructor(options: Direct4gDriverOptions = {}) {
    this.endpointMode = options.endpointMode ?? 'dev';
  }

  parseTelemetry(topic: string, payload: Uint8Array): NormalizedTelemetry[] {
    const endpointSn = parseTopicEndpointSn(topic, 'telemetry');
    if (!endpointSn) return [];

    const text = new TextDecoder().decode(payload).trim();
    if (text.length === 0) return [];

    let decoded: unknown;
    try {
      decoded = JSON.parse(text);
    } catch {
      return [];
    }

    const items = Array.isArray(decoded) ? decoded : [decoded];
    const result: NormalizedTelemetry[] = [];
    for (const item of items) {
      if (typeof item !== 'object' || item === null) continue;
      result.push(this.normalize(endpointSn, item as Direct4gTelemetryPayload));
    }
    return result;
  }

  parseCommandAck(topic: string, payload: Uint8Array): CommandAckResult | null {
    const endpointSn = parseTopicEndpointSn(topic, 'ack');
    if (!endpointSn) return null;

    let decoded: Direct4gAckPayload;
    try {
      decoded = JSON.parse(new TextDecoder().decode(payload)) as Direct4gAckPayload;
    } catch {
      return null;
    }
    const relay = normalizeRelay(decoded.relayState ?? decoded.relay);
    return {
      cmdId: decoded.cmdId,
      endpointSn,
      slaveId: decoded.slaveId ?? 1,
      ok: decoded.ok === true,
      relayState: relay,
      errorMessage: decoded.errorMessage,
    };
  }

  buildSwitchPacket(params: {
    endpointSn: string;
    modbusSlaveId: number;
    action: 'RELAY_CLOSE' | 'RELAY_OPEN';
    cmdId: string;
  }): SwitchPacket {
    return {
      topic: MqttTopics.cmd(this.endpointMode, params.endpointSn),
      payload: JSON.stringify({
        cmdId: params.cmdId,
        sn: params.endpointSn,
        slaveId: 1,
        action: params.action,
      }),
      qos: 1,
    };
  }

  private normalize(endpointSn: string, payload: Direct4gTelemetryPayload): NormalizedTelemetry {
    const totalKwh = new Decimal(payload.totalKwh ?? 0).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
    return {
      endpointSn,
      modbusSlaveId: 1,
      relayState: normalizeRelay(payload.relay) ?? 'OPEN',
      totalKwh: totalKwh.toFixed(3),
      powerW: round(payload.powerW ?? 0, 1),
      voltageV: round(payload.voltageV ?? 0, 1),
      currentA: round(payload.currentA ?? 0, 2),
      signalRsrpDbm: payload.rsrp === undefined ? undefined : round(payload.rsrp, 0),
      deviceTimestampMs: typeof payload.ts === 'number' ? payload.ts : Date.now(),
      rawFrame: JSON.stringify(payload),
    };
  }
}

function round(value: number, decimals: number): number {
  return Number(new Decimal(value).toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP).toFixed(decimals));
}

function normalizeRelay(value: unknown): BreakerRelayState | undefined {
  if (value === 'CLOSED' || value === 'OPEN') return value;
  return undefined;
}

const TELEMETRY_TOPIC_RE = /^tdcharge\/v1\/dev\/([^/]+)\/up\/telemetry$/;
const ACK_TOPIC_RE = /^tdcharge\/v1\/dev\/([^/]+)\/up\/ack$/;

function parseTopicEndpointSn(topic: string, kind: 'telemetry' | 'ack'): string | null {
  const matched = (kind === 'telemetry' ? TELEMETRY_TOPIC_RE : ACK_TOPIC_RE).exec(topic);
  return matched ? matched[1]! : null;
}
