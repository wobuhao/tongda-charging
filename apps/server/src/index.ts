import { readFileSync } from 'node:fs';
import mqtt, { type MqttClient } from 'mqtt';
import { GUARDIAN_TICK_INTERVAL_MS, MqttTopics } from '@tdcharge/shared';
import { buildServer } from './app.js';
import { createMysqlDb, type MysqlDbHandle } from './db/client.js';
import { DriverRegistry } from './iot/index.js';
import { AdminService } from './modules/admin/admin-service.js';
import { createJwtPrincipalResolver } from './modules/auth/jwt.js';
import { MonthlyReportExportService } from './modules/report/export-service.js';
import { TariffService } from './modules/tariff/tariff-service.js';
import { WhitelistService } from './modules/whitelist/whitelist-service.js';
import { OrderLifecycleService } from './order/order-lifecycle.js';
import { DrizzleMysqlTongdaStore } from './runtime/drizzle-store.js';
import { InMemoryTongdaStore } from './runtime/in-memory-store.js';
import { IotRuntimeBridge } from './runtime/iot-bridge.js';
import type { TongdaRuntimeStore } from './runtime/store-port.js';
import { WechatPayV3Provider } from './wechat/apiv3-provider.js';
import { WechatPayMockProvider, type IWechatPayProvider } from './wechat/pay-provider.js';

function createPayProviderFromEnv(): IWechatPayProvider {
  if (process.env.WECHAT_PAY_MODE === 'apiv3') {
    const keyPath = process.env.WECHAT_PRIVATE_KEY_PATH ?? './certs/apiclient_key.pem';
    return new WechatPayV3Provider({
      appId: process.env.WECHAT_APP_ID ?? '',
      mchId: process.env.WECHAT_MCH_ID ?? '',
      mchSerialNo: process.env.WECHAT_MCH_SERIAL_NO ?? '',
      apiV3Key: process.env.WECHAT_APIV3_KEY ?? '',
      privateKeyPem: readFileSync(keyPath, 'utf8'),
      notifyUrl: process.env.WECHAT_NOTIFY_URL ?? '',
      refundNotifyUrl: process.env.WECHAT_REFUND_NOTIFY_URL ?? '',
    });
  }
  return new WechatPayMockProvider();
}

async function createRuntimeStoreFromEnv(): Promise<{
  store: TongdaRuntimeStore;
  demoStore: InMemoryTongdaStore | null;
  dbHandle: MysqlDbHandle | null;
}> {
  const driver = process.env.STORE_DRIVER ?? (process.env.NODE_ENV === 'production' ? 'mysql' : 'memory');
  if (driver === 'mysql') {
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl) {
      throw new Error('STORE_DRIVER=mysql 时必须配置 DATABASE_URL');
    }
    const dbHandle = createMysqlDb(dbUrl);
    const store = new DrizzleMysqlTongdaStore(dbHandle.db);
    await store.ensureExtendedSchema(dbHandle.pool);
    await store.seedIfEmpty();
    return { store, demoStore: null, dbHandle };
  }
  const demoStore = await new InMemoryTongdaStore().seedDemoShowcase();
  return { store: demoStore, demoStore, dbHandle: null };
}

async function main() {
  const port = Number(process.env.PORT ?? 3000);
  const jwtSecret = process.env.JWT_SECRET ?? 'dev-only-jwt-secret-change-me';
  const brokerUrl = process.env.MQTT_BROKER_URL ?? 'mqtt://127.0.0.1:1883';
  const mqttEnabled = process.env.MQTT_ENABLED === 'true' || process.env.NODE_ENV === 'production';

  const { store, demoStore, dbHandle } = await createRuntimeStoreFromEnv();
  const drivers = DriverRegistry.withDefaults();
  const payProvider = createPayProviderFromEnv();

  let mqttClient: MqttClient | null = null;
  if (mqttEnabled) {
    mqttClient = mqtt.connect(brokerUrl, {
      username: process.env.MQTT_USERNAME || undefined,
      password: process.env.MQTT_PASSWORD || undefined,
      reconnectPeriod: 3000,
    });
  }

  const iotBridge = new IotRuntimeBridge(store, drivers, {
    publish(topic, payload, qos) {
      if (mqttClient) {
        mqttClient.publish(topic, Buffer.isBuffer(payload) ? payload : Buffer.from(payload), { qos });
      }
    },
  });

  const orderLifecycle = new OrderLifecycleService(store, payProvider, iotBridge);
  iotBridge.attachOrderLifecycle(orderLifecycle);

  if (mqttClient) {
    mqttClient.on('connect', () => {
      mqttClient?.subscribe(MqttTopics.allUpstreamWildcard, { qos: 1 });
    });
    mqttClient.on('message', (topic, message) => {
      void iotBridge.handleUpstreamMessage(topic, message);
    });
  }

  const resolvePrincipal = createJwtPrincipalResolver(jwtSecret);
  const adminService = new AdminService(store, iotBridge);
  const whitelistService = new WhitelistService(store);
  const tariffService = new TariffService(store);
  const reportService = new MonthlyReportExportService(store);

  const app = buildServer({
    jwtSecret,
    adminApi: {
      resolvePrincipal,
      auditRepo: store,
      platformRepo: store,
      adminService,
      whitelistService,
      tariffService,
      reportService,
    },
    coreApi: {
      resolvePrincipal,
      platformRepo: store,
      whitelistRepo: store,
      adminRepo: store,
      tariffService,
      orderStore: store,
      orderLifecycle,
      payProvider,
    },
  });

  // 未接真实 MQTT 硬件时，每 5 秒刷新模拟心跳并平滑波动 02 号桩充电功率与表底（兼容 memory 与 mysql 模式）
  const runDemoTelemetryTick = async () => {
    try {
      const nowMs = Date.now();
      const list = await store.listChargers();
      for (const c of list) {
        const isCharging = c.opStatus === 'CHARGING' || c.relayState === 'CLOSED';
        if (isCharging && c.opStatus !== 'SPARE') {
          const wave = Math.sin(nowMs / 18_000) * 165 + Math.cos(nowMs / 7_000) * 45;
          const powerW = Math.max(5800, Math.min(7100, Number((6610 + wave).toFixed(1))));
          const voltageV = Number((221.2 + Math.sin(nowMs / 25_000) * 1.4).toFixed(1));
          const currentA = Number((powerW / voltageV).toFixed(2));
          const deltaKwh = (powerW / 1000) * (5 / 3600);
          const nextKwh = (Number(c.lastTotalKwh) + deltaKwh).toFixed(3);
          await store.updateChargerTelemetry({
            chargerId: c.id,
            relayState: 'CLOSED',
            totalKwh: nextKwh,
            powerW,
            voltageV,
            currentA,
            seenAtMs: nowMs,
          });
        } else {
          await store.updateChargerTelemetry({
            chargerId: c.id,
            relayState: 'OPEN',
            totalKwh: c.lastTotalKwh,
            powerW: 0,
            voltageV: Number((220.4 + Math.sin(nowMs / 30_000) * 0.8).toFixed(1)),
            currentA: 0,
            seenAtMs: nowMs,
          });
        }
      }
    } catch {
      // 忽略单次仿真心跳异常，避免影响主进程
    }
  };
  if (!mqttEnabled) {
    void runDemoTelemetryTick();
  }
  const demoHeartbeatTimer = !mqttEnabled ? setInterval(() => void runDemoTelemetryTick(), 5_000) : null;

  const guardianTimer = setInterval(() => {
    void iotBridge.runPeriodicGuardianTick();
  }, GUARDIAN_TICK_INTERVAL_MS);

  const shutdown = async () => {
    if (demoHeartbeatTimer) clearInterval(demoHeartbeatTimer);
    clearInterval(guardianTimer);
    mqttClient?.end(true);
    await app.close();
    if (dbHandle) await dbHandle.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  await app.listen({ port, host: '127.0.0.1' });
}

void main();
