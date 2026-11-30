import { describe, expect, it } from 'vitest';
import { MqttTopics } from '@tdcharge/shared';
import { buildServer } from '../app.js';
import {
  buildRtuFrame,
  DriverRegistry,
  loadModbusRegisterMap,
} from '../iot/index.js';
import { AdminService } from '../modules/admin/admin-service.js';
import { createJwtPrincipalResolver } from '../modules/auth/jwt.js';
import { MonthlyReportExportService } from '../modules/report/export-service.js';
import { TariffService } from '../modules/tariff/tariff-service.js';
import { WhitelistService } from '../modules/whitelist/whitelist-service.js';
import { OrderLifecycleService } from '../order/order-lifecycle.js';
import { InMemoryTongdaStore } from '../runtime/in-memory-store.js';
import { IotRuntimeBridge } from '../runtime/iot-bridge.js';
import { WechatPayMockProvider } from '../wechat/pay-provider.js';

const JWT_SECRET = 'tongda-e2e-lab-secret-2026';
const GW_SN = 'USR-GW-TD01';

/** 构造标准 Modbus-RTU FC03 响应帧（严格匹配 apps/server/config/modbus-register-map.json 8 寄存器点表） */
function buildModbusTelemetryFrame(params: {
  slaveId: number;
  totalKwh: number;
  voltageV: number;
  currentA: number;
  powerW: number;
  relayClosed: boolean;
}): Uint8Array {
  const map = loadModbusRegisterMap();
  const rawKwh = Math.round(params.totalKwh / map.telemetry.totalKwh.scale);
  const rawPower = Math.round(params.powerW / map.telemetry.powerW.scale);
  const regs = [
    (rawKwh >>> 16) & 0xffff,
    rawKwh & 0xffff,
    Math.round(params.voltageV / map.telemetry.voltageV.scale) & 0xffff,
    Math.round(params.currentA / map.telemetry.currentA.scale) & 0xffff,
    (rawPower >>> 16) & 0xffff,
    rawPower & 0xffff,
    -78 & 0xffff,
    params.relayClosed ? map.control.relayState.closedValue : map.control.relayState.openValue,
  ];

  const byteCount = regs.length * 2;
  const pdu = new Uint8Array(3 + byteCount);
  pdu[0] = params.slaveId;
  pdu[1] = 0x03;
  pdu[2] = byteCount;
  for (let i = 0; i < regs.length; i++) {
    pdu[3 + i * 2] = (regs[i]! >>> 8) & 0xff;
    pdu[3 + i * 2 + 1] = regs[i]! & 0xff;
  }
  return buildRtuFrame(pdu, map.protocol.crc16.byteOrder);
}

/** 构造方案 A USR-DR512 JSON 包装的遥测上报报文 */
function buildGatewayEnvelope(
  frames: Array<{ slaveId: number; rtu: Uint8Array }>,
  tsMs: number
): Uint8Array {
  return Buffer.from(
    JSON.stringify({
      ts: tsMs,
      frames: frames.map((f) => ({
        slaveId: f.slaveId,
        rtu: Buffer.from(f.rtu).toString('hex').toUpperCase(),
      })),
    }),
    'utf8'
  );
}

/**
 * 实验室桌面准入 T1–T6 全链路端到端仿真套件：
 * 串联 Fastify HTTP API + JWT 鉴权 + UsrDr512ModbusDriver + 4 从站总线 + OrderLifecycle +
 * TimeSliceCalculator + LowPowerGuardian + WechatPayMockProvider + 月结财务导出。
 */
describe('Tongda Lab Acceptance E2E Suite (T1 - T6)', () => {
  async function setupLab(initialNowMs: number) {
    let clockMs = initialNowMs;
    const now = () => clockMs;
    const setClock = (ms: number) => {
      clockMs = ms;
    };

    const store = new InMemoryTongdaStore(now).seedTongdaDefaults(clockMs);
    await store.upsert({
      empNo: 'TD001',
      empName: '张工',
      phone: '13800000001',
      deptName: '生产部',
      plateNo: '川A12345',
      role: 'EMPLOYEE',
      status: 'ACTIVE',
    });
    await store.upsert({
      empNo: 'TD999',
      empName: '李主管',
      phone: '13800000999',
      deptName: '行政部',
      plateNo: null,
      role: 'ADMIN',
      status: 'ACTIVE',
    });

    const published: Array<{ topic: string; payload: Uint8Array | string }> = [];
    const drivers = DriverRegistry.withDefaults();
    const iotBridge = new IotRuntimeBridge(
      store,
      drivers,
      {
        publish(topic, payload) {
          published.push({ topic, payload });
        },
      },
      now
    );

    const payProvider = new WechatPayMockProvider();
    const orderLifecycle = new OrderLifecycleService(store, payProvider, iotBridge);
    iotBridge.attachOrderLifecycle(orderLifecycle);

    const resolvePrincipal = createJwtPrincipalResolver(JWT_SECRET);
    const app = buildServer({
      jwtSecret: JWT_SECRET,
      logger: false,
      adminApi: {
        resolvePrincipal,
        adminService: new AdminService(store, iotBridge),
        whitelistService: new WhitelistService(store),
        tariffService: new TariffService(store),
        reportService: new MonthlyReportExportService(store),
      },
      coreApi: {
        resolvePrincipal,
        whitelistRepo: store,
        adminRepo: store,
        tariffService: new TariffService(store),
        orderStore: store,
        orderLifecycle,
        payProvider,
        now,
      },
    });

    return { app, store, iotBridge, published, now, setClock };
  }

  it('T1 & T2: 4-slave Modbus-RTU bus telemetry, power-loss non-volatile kWh & orphan relay kill', async () => {
    const t0 = new Date('2026-12-01T09:00:00+08:00').getTime();
    const { store, iotBridge, published } = await setupLab(t0);
    const topic = MqttTopics.telemetry('gw', GW_SN);

    // 4 台断路器 01/02/03/04 串联轮询上报（模拟 02 号桩烧水后掉电重启仍保留 200.350 kWh 且分闸保持）
    const batch = buildGatewayEnvelope(
      [
        { slaveId: 1, rtu: buildModbusTelemetryFrame({ slaveId: 1, totalKwh: 100.0, voltageV: 221.5, currentA: 0, powerW: 0, relayClosed: false }) },
        { slaveId: 2, rtu: buildModbusTelemetryFrame({ slaveId: 2, totalKwh: 200.35, voltageV: 220.8, currentA: 0, powerW: 0, relayClosed: false }) },
        { slaveId: 3, rtu: buildModbusTelemetryFrame({ slaveId: 3, totalKwh: 300.0, voltageV: 222.0, currentA: 0, powerW: 0, relayClosed: false }) },
        { slaveId: 4, rtu: buildModbusTelemetryFrame({ slaveId: 4, totalKwh: 0.0, voltageV: 221.0, currentA: 0, powerW: 0, relayClosed: false }) },
      ],
      t0 + 5000
    );
    await iotBridge.handleUpstreamMessage(topic, batch, t0 + 5000);

    expect(store.chargers.get(2)?.lastTotalKwh).toBe('200.350');
    expect(store.chargers.get(2)?.relayState).toBe('OPEN');
    expect(store.chargers.get(4)?.opStatus).toBe('SPARE');

    // 模拟 03 号桩在无订单状态下异常物理合闸 -> 触发孤儿合闸防护立即发分闸指令
    const orphanFrame = buildGatewayEnvelope(
      [{ slaveId: 3, rtu: buildModbusTelemetryFrame({ slaveId: 3, totalKwh: 300.0, voltageV: 222.0, currentA: 0, powerW: 0, relayClosed: true }) }],
      t0 + 10_000
    );
    await iotBridge.handleUpstreamMessage(topic, orphanFrame, t0 + 10_000);
    expect(published.length).toBe(1);
    expect(published[0]!.topic).toBe(MqttTopics.cmd('gw', GW_SN));
  });

  it('T3 & T5: Full HTTP+JWT+MQTT cross-tariff (09:30 -> 10:30) prepay, auto-refund & monthly report', async () => {
    const tStart = new Date('2026-12-01T09:30:00+08:00').getTime();
    const { app, iotBridge, published, setClock } = await setupLab(tStart);
    const topic = MqttTopics.telemetry('gw', GW_SN);

    // 1. 员工白名单绑定拿 JWT（非白名单应被 403 拦截）
    const badBind = await app.inject({
      method: 'POST',
      url: '/api/v1/employee/bind',
      payload: { wxCode: 'bad', empNo: 'OUTSIDER', empName: '外来人' },
    });
    expect(badBind.statusCode).toBe(403);

    const bindRes = await app.inject({
      method: 'POST',
      url: '/api/v1/employee/bind',
      payload: { wxCode: 'wx_code_001', empNo: 'TD001', empName: '张工' },
    });
    expect(bindRes.statusCode).toBe(200);
    const { token } = bindRes.json() as { token: string };

    // 2. 扫码下单预付 ¥30.00
    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { Authorization: `Bearer ${token}` },
      payload: { chargerCode: 'TD-AC01', prepayAmountFen: 3000 },
    });
    expect(orderRes.statusCode).toBe(200);
    const { orderNo } = orderRes.json() as { orderNo: string };

    // 3. 微信支付回调成功 -> 下发合闸指令
    const payRes = await app.inject({
      method: 'POST',
      url: '/api/v1/wechat/pay-notify',
      payload: { orderNo, wxTransactionId: 'WX_TX_20261201_01' },
    });
    expect(payRes.statusCode).toBe(200);
    expect(published.length).toBe(1);

    // 4. 断路器合闸成功上报（09:30:05），进入 CHARGING
    const tClose = tStart + 5000;
    setClock(tClose);
    await iotBridge.handleUpstreamMessage(
      topic,
      buildGatewayEnvelope(
        [{ slaveId: 1, rtu: buildModbusTelemetryFrame({ slaveId: 1, totalKwh: 100.0, voltageV: 220, currentA: 30, powerW: 6600, relayClosed: true }) }],
        tClose
      ),
      tClose
    );

    // 5. 10:00 整点快照上报（已充 3.000 kWh 市电档 @0.90 = ¥2.70）
    const tBoundary = new Date('2026-12-01T10:00:00+08:00').getTime();
    setClock(tBoundary);
    await iotBridge.handleUpstreamMessage(
      topic,
      buildGatewayEnvelope(
        [{ slaveId: 1, rtu: buildModbusTelemetryFrame({ slaveId: 1, totalKwh: 103.0, voltageV: 220, currentA: 30, powerW: 6600, relayClosed: true }) }],
        tBoundary
      ),
      tBoundary
    );

    // 6. 10:30 员工主动点击结束充电，分闸稳态表底 106.000（光伏档 3.000 kWh @0.50 = ¥1.50，合计 ¥4.20，退差 ¥25.80）
    const tEnd = new Date('2026-12-01T10:30:00+08:00').getTime();
    setClock(tEnd);
    const stopRes = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${orderNo}/stop`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(stopRes.statusCode).toBe(200);

    await iotBridge.handleUpstreamMessage(
      topic,
      buildGatewayEnvelope(
        [{ slaveId: 1, rtu: buildModbusTelemetryFrame({ slaveId: 1, totalKwh: 106.0, voltageV: 220, currentA: 0, powerW: 0, relayClosed: false }) }],
        tEnd + 1000
      ),
      tEnd + 1000
    );

    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/v1/orders/${orderNo}`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(detailRes.statusCode).toBe(200);
    const detail = detailRes.json() as {
      status: string;
      totalKwh: string;
      pvKwh: string;
      gridKwh: string;
      actualAmountFen: number;
      refundAmountFen: number;
      refundStatus: string;
    };
    expect(detail.status).toBe('COMPLETED');
    expect(detail.totalKwh).toBe('6.000');
    expect(detail.gridKwh).toBe('3.000');
    expect(detail.pvKwh).toBe('3.000');
    expect(detail.actualAmountFen).toBe(420);
    expect(detail.refundAmountFen).toBe(2580);
    expect(detail.refundStatus).toBe('SUCCESS');

    // 7. 管理员登录后导出 2026-12 财务月结对账报表，核对金额精确一致
    const adminLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin/login',
      payload: { empNo: 'TD999', empName: '李主管', password: 'tdcharge-admin' },
    });
    expect(adminLogin.statusCode).toBe(200);
    const { token: adminToken } = adminLogin.json() as { token: string };

    const reportRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/report/monthly?startMonth=2026-12&endMonth=2026-12',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(reportRes.statusCode).toBe(200);
    const report = reportRes.json() as { items: Array<{ empNo: string; actualTotalFen: number; refundTotalFen: number }> };
    expect(report.items).toHaveLength(1);
    expect(report.items[0]!.empNo).toBe('TD001');
    expect(report.items[0]!.actualTotalFen).toBe(420);
    expect(report.items[0]!.refundTotalFen).toBe(2580);
  });

  it('T4: <50W for 15 minutes after load triggers automatic relay open & refund', async () => {
    const t0 = new Date('2026-12-01T11:00:00+08:00').getTime();
    const { app, store, iotBridge, setClock } = await setupLab(t0);
    const topic = MqttTopics.telemetry('gw', GW_SN);

    const { token } = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/employee/bind',
        payload: { wxCode: 'wx_04', empNo: 'TD001', empName: '张工' },
      })
    ).json() as { token: string };

    const { orderNo } = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { Authorization: `Bearer ${token}` },
        payload: { chargerCode: 'TD-AC02', prepayAmountFen: 3000 },
      })
    ).json() as { orderNo: string };

    await app.inject({
      method: 'POST',
      url: '/api/v1/wechat/pay-notify',
      payload: { orderNo, wxTransactionId: 'WX_TX_T4' },
    });

    // 合闸并先进入 6600W 正常带载
    setClock(t0 + 3000);
    await iotBridge.handleUpstreamMessage(
      topic,
      buildGatewayEnvelope(
        [{ slaveId: 2, rtu: buildModbusTelemetryFrame({ slaveId: 2, totalKwh: 200.0, voltageV: 220, currentA: 30, powerW: 6600, relayClosed: true }) }],
        t0 + 3000
      ),
      t0 + 3000
    );
    setClock(t0 + 60_000);
    await iotBridge.handleUpstreamMessage(
      topic,
      buildGatewayEnvelope(
        [{ slaveId: 2, rtu: buildModbusTelemetryFrame({ slaveId: 2, totalKwh: 201.0, voltageV: 220, currentA: 30, powerW: 6600, relayClosed: true }) }],
        t0 + 60_000
      ),
      t0 + 60_000
    );

    // 拔枪降至 0W（开始 15 分钟倒计时）
    const tUnplug = t0 + 120_000;
    setClock(tUnplug);
    await iotBridge.handleUpstreamMessage(
      topic,
      buildGatewayEnvelope(
        [{ slaveId: 2, rtu: buildModbusTelemetryFrame({ slaveId: 2, totalKwh: 201.0, voltageV: 220, currentA: 0, powerW: 0, relayClosed: true }) }],
        tUnplug
      ),
      tUnplug
    );

    // 15 分钟整收到在线低功率心跳 -> 自动触发 LOW_POWER_15M 分闸
    const tExpire = tUnplug + 15 * 60_000;
    setClock(tExpire);
    await iotBridge.handleUpstreamMessage(
      topic,
      buildGatewayEnvelope(
        [{ slaveId: 2, rtu: buildModbusTelemetryFrame({ slaveId: 2, totalKwh: 201.0, voltageV: 220, currentA: 0, powerW: 0, relayClosed: true }) }],
        tExpire
      ),
      tExpire
    );

    const stoppingOrder = await store.getOrder(orderNo);
    expect(stoppingOrder?.status).toBe('STOPPING');
    expect(stoppingOrder?.stopReason).toBe('LOW_POWER_15M');

    // 设备分闸回传完成结算（1 kWh 光伏档 = 50 分，退差 2950 分）
    await iotBridge.handleUpstreamMessage(
      topic,
      buildGatewayEnvelope(
        [{ slaveId: 2, rtu: buildModbusTelemetryFrame({ slaveId: 2, totalKwh: 201.0, voltageV: 220, currentA: 0, powerW: 0, relayClosed: false }) }],
        tExpire + 1000
      ),
      tExpire + 1000
    );

    const settled = await store.getOrder(orderNo);
    expect(settled?.status).toBe('COMPLETED');
    expect(settled?.bill?.actualAmountFen).toBe(50);
    expect(settled?.bill?.refundAmountFen).toBe(2950);
  });

  it('T6: 15s open-timeout with offline gateway triggers automatic 100% full refund', async () => {
    const t0 = new Date('2026-12-01T14:00:00+08:00').getTime();
    const { app, store, iotBridge, setClock } = await setupLab(t0);

    const { token } = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/employee/bind',
        payload: { wxCode: 'wx_06', empNo: 'TD001', empName: '张工' },
      })
    ).json() as { token: string };

    const { orderNo } = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { Authorization: `Bearer ${token}` },
        payload: { chargerCode: 'TD-AC03', prepayAmountFen: 100 },
      })
    ).json() as { orderNo: string };

    await app.inject({
      method: 'POST',
      url: '/api/v1/wechat/pay-notify',
      payload: { orderNo, wxTransactionId: 'WX_TX_T6' },
    });

    // 模拟拔掉 4G 天线，15 秒无任何合闸回执 -> 守护巡检触发 100% 全额退款
    setClock(t0 + 15_000);
    await iotBridge.runPeriodicGuardianTick(t0 + 15_000);

    const failedOrder = await store.getOrder(orderNo);
    expect(failedOrder?.status).toBe('REFUNDED_ABNORMAL');
    expect(failedOrder?.stopReason).toBe('OPEN_TIMEOUT_15S');
    expect(failedOrder?.bill?.refundAmountFen).toBe(100);
    expect(failedOrder?.wxOutRefundNo).toBe(`RF_${orderNo}`);
  });
});
