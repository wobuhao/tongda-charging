import { connect } from 'mqtt';
import { Direct4gDeviceSimulator, type Direct4gSimMode } from './direct-4g-sim.js';
import { UsrDr512GatewaySimulator, type UsrSimMode } from './usr-gateway-sim.js';

/**
 * 本地设备模拟器 CLI：把模拟器接入本机 EMQX，替代真机联调。
 *
 * 用法示例：
 *   node dist/cli.js --scheme a --sn GW-TD-0001 --mode CHARGING_7KW
 *   node dist/cli.js --scheme b --sn DEV-TD-0001 --mode UNPLUGGED_0W
 * 环境变量：TDCHARGE_MQTT_URL（默认 mqtt://127.0.0.1:1883）、TDCHARGE_SIM_INTERVAL_MS（默认 5000）
 */

interface CliOptions {
  scheme: 'a' | 'b';
  sn: string;
  mode: UsrSimMode;
  intervalMs: number;
  brokerUrl: string;
}

function parseArgs(argv: string[]): CliOptions {
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      flags.set(key, next);
      i++;
    } else {
      flags.set(key, 'true');
    }
  }

  const scheme = flags.get('scheme') === 'b' ? 'b' : 'a';
  const rawMode = flags.get('mode') ?? 'CHARGING_7KW';
  const mode = rawMode as UsrSimMode;
  const sn = flags.get('sn') ?? (scheme === 'a' ? 'GW-TD-0001' : 'DEV-TD-0001');
  const intervalMs = Number(process.env.TDCHARGE_SIM_INTERVAL_MS ?? flags.get('interval') ?? 5000);
  const brokerUrl = flags.get('broker') ?? process.env.TDCHARGE_MQTT_URL ?? 'mqtt://127.0.0.1:1883';
  return { scheme, sn, mode, intervalMs, brokerUrl };
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  const client = connect(options.brokerUrl, { clientId: `tdcharge-sim-${options.scheme}-${options.sn}` });

  const publish = (topic: string, payload: string): void => {
    client.publish(topic, payload, { qos: 1 });
  };
  const preview = (topic: string, payload: string): void => {
    console.log(`[sim] ↓ ${topic}\n${payload}`);
  };

  client.on('connect', () => {
    console.log(`[sim] connected to ${options.brokerUrl} (scheme=${options.scheme}, sn=${options.sn}, mode=${options.mode})`);

    if (options.scheme === 'a') {
      const gateway = new UsrDr512GatewaySimulator({ endpointSn: options.sn, mode: options.mode });
      client.subscribe(gateway.cmdTopic, { qos: 1 });
      client.on('message', (topic, payload) => {
        if (topic !== gateway.cmdTopic) return;
        const reply = gateway.handleCommand(payload.toString());
        if (reply) {
          publish(reply.topic, reply.payload);
          preview(reply.topic, reply.payload);
        }
      });
      setInterval(() => {
        const message = gateway.buildTelemetryMessage();
        if (message) publish(message.topic, message.payload);
      }, options.intervalMs);
      return;
    }

    const device = new Direct4gDeviceSimulator({ sn: options.sn, mode: options.mode as Direct4gSimMode });
    client.subscribe(device.cmdTopic, { qos: 1 });
    client.on('message', (topic, payload) => {
      if (topic !== device.cmdTopic) return;
      const reply = device.handleCommand(payload.toString());
      if (reply) {
        publish(reply.topic, reply.payload);
        preview(reply.topic, reply.payload);
      }
    });
    setInterval(() => {
      const message = device.buildTelemetryMessage();
      if (message) publish(message.topic, message.payload);
    }, options.intervalMs);
  });

  client.on('error', (error) => {
    console.error(`[sim] mqtt error: ${error.message}`);
  });
}

main();
