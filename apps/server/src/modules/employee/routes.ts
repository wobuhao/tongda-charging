import { Decimal } from 'decimal.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  ADMIN_CONSOLE_ROLES,
  CHARGER_ONLINE_WINDOW_MS,
  CreateOrderRequestSchema,
  DEFAULT_PREPAY_AMOUNT_FEN,
  DEFAULT_ROLE_PERMISSIONS,
  EmployeeBindRequestSchema,
  type ChargerSummaryDto,
  type OrderDetailDto,
  type OrderStatus,
} from '@tdcharge/shared';
import {
  calculateTimeSlicedBill,
  matchTariffSlot,
  type RawMeterSnapshot,
} from '../../billing/time-slice-calculator.js';
import type { OrderLifecycleService, OrderRecord } from '../../order/order-lifecycle.js';
import type { IWechatPayProvider } from '../../wechat/pay-provider.js';
import { decryptWechatV3Resource } from '../../wechat/apiv3-provider.js';
import type { AdminChargerMonitorDto, AdminRepository } from '../admin/admin-service.js';
import { verifyPassword } from '../auth/password.js';
import {
  assertPermission,
  assertRole,
  HttpError,
  type AuthenticatedPrincipal,
  type PermissionChecker,
  type PrincipalResolver,
} from '../auth/rbac.js';
import { signJwt } from '../auth/jwt.js';
import { parseWith } from '../http.js';
import { buildVisitorTariffSlots } from '../platform/routes.js';
import type { PlatformRepository } from '../platform/platform-repository.js';
import type { TariffService } from '../tariff/tariff-service.js';
import type { EmployeeRecord, WhitelistRepository } from '../whitelist/whitelist-service.js';

export interface EmployeeOrderStore {
  findChargerByCode(chargerCode: string): Promise<AdminChargerMonitorDto | null>;
  listOrdersByEmployee(employeeId: number): Promise<OrderRecord[]>;
  listAbnormalOrders(): Promise<OrderRecord[]>;
  getOrder(orderNo: string): Promise<OrderRecord | null>;
  createOrder(order: OrderRecord): Promise<void>;
  getOrderSnapshots(orderNo: string): Promise<RawMeterSnapshot[]>;
  bindEmployeeOpenid(empNo: string, wxOpenid: string): Promise<EmployeeRecord>;
  findEmployeeById(employeeId: number): Promise<EmployeeRecord | null>;
}

export interface CoreRoutesDeps {
  jwtSecret: string;
  adminPassword?: string;
  wechatApiV3Key?: string;
  resolvePrincipal: PrincipalResolver;
  checkPermission?: PermissionChecker;
  platformRepo?: PlatformRepository;
  whitelistRepo: WhitelistRepository;
  adminRepo: AdminRepository;
  tariffService: TariffService;
  orderStore: EmployeeOrderStore;
  orderLifecycle: OrderLifecycleService;
  payProvider: IWechatPayProvider;
  now?: () => number;
}

const AdminLoginSchema = z
  .object({
    username: z.string().trim().min(1).optional(),
    empNo: z.string().trim().min(1).optional(),
    empName: z.string().trim().optional(),
    password: z.string().min(1),
  })
  .refine((v) => Boolean(v.username || v.empNo), { message: '请输入登录账号或工号' });

const SettleAbnormalOrderSchema = z.object({
  endKwh: z.string().regex(/^\d+(\.\d{1,3})?$/, '结束表底必须为非负数字（最多三位小数）'),
  remark: z.string().trim().min(2).max(200),
});

const MockPayNotifySchema = z.object({
  orderNo: z.string().min(1),
  wxTransactionId: z.string().min(1),
});

const WechatV3NotifySchema = z.object({
  resource: z.object({
    ciphertext: z.string().min(1),
    nonce: z.string().min(1),
    associated_data: z.string().default(''),
  }),
});

function inferRefundStatus(order: OrderRecord): 'NONE' | 'PENDING' | 'PROCESSING' | 'SUCCESS' | 'FAILED' {
  if (order.status === 'OPEN_FAILED_REFUNDING' || order.status === 'SETTLING') return 'PROCESSING';
  if (order.status === 'REFUNDED_ABNORMAL') return 'SUCCESS';
  if (order.status === 'COMPLETED') {
    return (order.bill?.refundAmountFen ?? 0) > 0 ? 'SUCCESS' : 'NONE';
  }
  return 'NONE';
}

function toOrderDetailDto(order: OrderRecord, chargerName: string): OrderDetailDto & { refundStatus: string } {
  return {
    orderNo: order.orderNo,
    chargerCode: order.chargerCode,
    chargerName,
    status: order.status,
    prepayAmountFen: order.prepayAmountFen,
    startKwh: order.startKwh,
    endKwh: order.endKwh,
    totalKwh: order.bill?.totalKwh ?? '0.000',
    pvKwh: order.bill?.pvKwh ?? '0.000',
    gridKwh: order.bill?.gridKwh ?? '0.000',
    actualAmountFen: order.bill?.actualAmountFen ?? 0,
    refundAmountFen: order.bill?.refundAmountFen ?? 0,
    slices: order.bill?.slices ?? [],
    stopReason: order.stopReason,
    chargingStartedAt: order.chargingStartedAtMs ? new Date(order.chargingStartedAtMs).toISOString() : null,
    endedAt: order.endedAtMs ? new Date(order.endedAtMs).toISOString() : null,
    settledAt: order.settledAtMs ? new Date(order.settledAtMs).toISOString() : null,
    refundStatus: inferRefundStatus(order),
  };
}

function generateOrderNo(nowMs: number): string {
  const d = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const rand = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
  return `TD${stamp}${rand}`;
}

export function registerCoreRoutes(app: FastifyInstance, deps: CoreRoutesDeps): void {
  const getNow = deps.now ?? (() => Date.now());
  const allRoles = ['SUPER_ADMIN', 'ADMIN', 'FINANCE', 'OPERATOR', 'EMPLOYEE', 'VISITOR'] as const;

  // 1. 员工首次微信登录 + 工号姓名白名单绑定
  app.post('/api/v1/employee/bind', async (request) => {
    const body = parseWith(EmployeeBindRequestSchema, request.body);
    const emp = await deps.whitelistRepo.findByEmpNo(body.empNo);
    if (!emp || emp.empName !== body.empName) {
      throw new HttpError(403, '您不在通达集团员工充电白名单内或姓名工号不匹配，请联系行政管理员登记');
    }
    if (emp.status !== 'ACTIVE') {
      throw new HttpError(403, '该员工充电权限已停用，请联系管理员');
    }
    const openid = emp.wxOpenid ?? `wx_openid_${body.empNo}_${body.wxCode.slice(0, 8)}`;
    const bound = await deps.orderStore.bindEmployeeOpenid(emp.empNo, openid);
    const principal: AuthenticatedPrincipal = {
      operatorId: bound.id,
      role: bound.role,
      empNo: bound.empNo,
      empName: bound.empName,
    };
    const token = signJwt(principal, deps.jwtSecret);
    return {
      token,
      profile: {
        empNo: bound.empNo,
        empName: bound.empName,
        deptName: bound.deptName,
        phone: bound.phone,
        plateNo: bound.plateNo,
        role: bound.role,
      },
    };
  });

  // 2. 方案 B PC Web 管理员登录（支持内置超管 admin/admin123、后台账号及白名单管理员/财务）
  app.post('/api/v1/auth/admin/login', async (request) => {
    const body = parseWith(AdminLoginSchema, request.body);
    const loginKey = (body.username ?? body.empNo ?? '').trim();

    // 优先校验 admin_accounts 表（含默认超管 admin / admin123 与超管新建账号）
    if (deps.platformRepo) {
      const account = await deps.platformRepo.findAdminAccountByUsername(loginKey);
      if (account) {
        if (account.status !== 'ACTIVE') {
          throw new HttpError(403, '该后台账号已停用，请联系超级管理员');
        }
        if (!verifyPassword(body.password, account.passwordHash)) {
          throw new HttpError(401, '账号或密码错误');
        }
        const nowMs = getNow();
        await deps.platformRepo.touchAdminAccountLogin(account.username, nowMs);
        const permissions = await deps.platformRepo.getRolePermissions(account.role);
        const token = signJwt(
          {
            operatorId: account.id,
            role: account.role,
            empNo: account.username,
            empName: account.displayName,
          },
          deps.jwtSecret
        );
        await deps.adminRepo.writeAuditLog({
          operatorId: account.id,
          actionType: 'ADMIN_LOGIN',
          targetId: `account:${account.username}`,
          beforeJson: null,
          afterJson: {
            loginMode: 'ADMIN_ACCOUNT',
            role: account.role,
            operatorName: account.displayName,
            operatorAccount: account.username,
          },
          clientIp: request.ip,
        });
        return {
          token,
          username: account.username,
          empNo: account.username,
          empName: account.displayName,
          role: account.role,
          deptName: account.role === 'SUPER_ADMIN' ? '系统管理部' : '运营中心',
          permissions,
        };
      }
    }

    // 兼容原有员工白名单中的 ADMIN / FINANCE / OPERATOR 登录
    const expectedPwd = deps.adminPassword ?? process.env.ADMIN_WEB_PASSWORD ?? 'tdcharge-admin';
    if (body.password !== expectedPwd) {
      throw new HttpError(401, '管理员密码错误');
    }
    const emp = await deps.whitelistRepo.findByEmpNo(loginKey);
    if (!emp || emp.status !== 'ACTIVE') {
      throw new HttpError(403, '账号不存在或已停用');
    }
    if (body.empName && body.empName.trim().length > 0 && emp.empName !== body.empName.trim()) {
      throw new HttpError(403, '工号与姓名不匹配');
    }
    if (!ADMIN_CONSOLE_ROLES.includes(emp.role)) {
      throw new HttpError(403, '仅管理员或财务角色可登录后台');
    }
    const permissions = deps.platformRepo
      ? await deps.platformRepo.getRolePermissions(emp.role)
      : [...(DEFAULT_ROLE_PERMISSIONS[emp.role] ?? [])];
    const token = signJwt(
      { operatorId: emp.id, role: emp.role, empNo: emp.empNo, empName: emp.empName },
      deps.jwtSecret
    );
    await deps.adminRepo.writeAuditLog({
      operatorId: emp.id,
      actionType: 'ADMIN_LOGIN',
      targetId: `emp:${emp.empNo}`,
      beforeJson: null,
      afterJson: {
        loginMode: 'WHITELIST_EMP',
        role: emp.role,
        operatorName: emp.empName,
        operatorAccount: emp.empNo,
      },
      clientIp: request.ip,
    });
    return {
      token,
      username: emp.empNo,
      empNo: emp.empNo,
      empName: emp.empName,
      role: emp.role,
      deptName: emp.deptName,
      permissions,
    };
  });

  // 3. 员工/外来访客扫码查看充电桩详情与当前光伏分时电价
  app.get('/api/v1/chargers/:chargerCode', async (request) => {
    const principal = assertRole(deps.resolvePrincipal(request), allRoles);
    const { chargerCode } = request.params as { chargerCode: string };
    const charger = await deps.orderStore.findChargerByCode(chargerCode);
    if (!charger) {
      throw new HttpError(404, `未找到充电桩: ${chargerCode}`);
    }
    const activeTariff = await deps.tariffService.getActive();
    if (!activeTariff) {
      throw new HttpError(500, '系统尚未配置光伏分时电价规则');
    }

    let timeSlots = activeTariff.timeSlots;
    let prepayDefaultFen = activeTariff.defaultPrepayFen || DEFAULT_PREPAY_AMOUNT_FEN;
    if (principal.role === 'VISITOR' && deps.platformRepo) {
      const policy = await deps.platformRepo.getVisitorPolicy();
      if (!policy.enabled) {
        throw new HttpError(403, '园区暂未对外来人员开放充电服务');
      }
      if (!policy.allowedChargerCodes.includes(charger.chargerCode)) {
        throw new HttpError(403, `充电桩 ${charger.chargerCode} 仅限内部员工使用，请更换访客可用桩`);
      }
      timeSlots = buildVisitorTariffSlots(activeTariff.timeSlots, policy);
      prepayDefaultFen = policy.prepayAmountFen || prepayDefaultFen;
    }

    const nowMs = getNow();
    const lastSeenMs = charger.lastSeenAt ? new Date(charger.lastSeenAt).getTime() : 0;
    const isOnline = lastSeenMs > 0 && nowMs - lastSeenMs <= CHARGER_ONLINE_WINDOW_MS;
    const summary: ChargerSummaryDto = {
      id: charger.id,
      chargerCode: charger.chargerCode,
      chargerName: charger.chargerName,
      driverType: charger.driverType,
      opStatus: isOnline ? charger.opStatus : 'OFFLINE',
      relayState: charger.relayState,
      lastTotalKwh: charger.lastTotalKwh,
      lastPowerW: charger.lastPowerW,
      lastVoltageV: charger.lastVoltageV,
      lastCurrentA: charger.lastCurrentA,
      currentOrderNo: charger.currentOrderNo,
      lastSeenAt: charger.lastSeenAt,
      isOnline,
    };
    return {
      charger: summary,
      tariff: {
        versionNo: activeTariff.versionNo,
        defaultPrepayFen: prepayDefaultFen,
        timeSlots,
      },
      prepayDefaultFen,
      prepayOptionsFen: [2000, prepayDefaultFen, 5000].filter((v, i, arr) => arr.indexOf(v) === i),
    };
  });

  // 4. 创建预付充电订单并返回微信 JSAPI 支付参数（员工 + 访客双通道）
  app.post('/api/v1/orders', async (request) => {
    const principal = assertRole(deps.resolvePrincipal(request), allRoles);
    const body = parseWith(CreateOrderRequestSchema, request.body);
    const emp = await deps.whitelistRepo.findByEmpNo(principal.empNo);
    if (!emp || emp.status !== 'ACTIVE') {
      throw new HttpError(403, '充电账户状态异常，无法启动充电');
    }

    const charger = await deps.orderStore.findChargerByCode(body.chargerCode);
    if (!charger) {
      throw new HttpError(404, `未找到充电桩: ${body.chargerCode}`);
    }
    const nowMs = getNow();
    const lastSeenMs = charger.lastSeenAt ? new Date(charger.lastSeenAt).getTime() : 0;
    if (!lastSeenMs || nowMs - lastSeenMs > CHARGER_ONLINE_WINDOW_MS) {
      throw new HttpError(409, '充电桩当前离线，请检查 4G 信号或更换相邻空闲桩');
    }
    if (charger.opStatus !== 'IDLE' || charger.currentOrderNo !== null) {
      throw new HttpError(409, '该充电桩正在使用中或处于非空闲状态');
    }

    const activeTariff = await deps.tariffService.getActive();
    if (!activeTariff) {
      throw new HttpError(500, '系统尚未配置光伏分时电价规则');
    }

    let orderSlots = activeTariff.timeSlots;
    let defaultPrepay = activeTariff.defaultPrepayFen ?? DEFAULT_PREPAY_AMOUNT_FEN;
    if (principal.role === 'VISITOR' && deps.platformRepo) {
      const policy = await deps.platformRepo.getVisitorPolicy();
      if (!policy.enabled) {
        throw new HttpError(403, '园区当前暂未对外来人员开放充电服务');
      }
      if (!policy.allowedChargerCodes.includes(charger.chargerCode)) {
        throw new HttpError(403, `充电桩 ${charger.chargerCode} 未向外来人员开放`);
      }
      orderSlots = buildVisitorTariffSlots(activeTariff.timeSlots, policy);
      defaultPrepay = policy.prepayAmountFen || defaultPrepay;
    }

    const prepayAmountFen = body.prepayAmountFen ?? defaultPrepay;
    const orderNo = generateOrderNo(nowMs);
    const order: OrderRecord = {
      orderNo,
      chargerId: charger.id,
      chargerCode: charger.chargerCode,
      endpointSn: charger.endpointSn,
      modbusSlaveId: charger.modbusSlaveId,
      employeeId: emp.id,
      status: 'CREATED',
      prepayAmountFen,
      wxTransactionId: null,
      wxOutRefundNo: null,
      wxRefundId: null,
      tariffSlots: orderSlots,
      startKwh: null,
      endKwh: null,
      bill: null,
      stopReason: null,
      settleIdempotencyKey: null,
      paidAtMs: null,
      chargingStartedAtMs: null,
      endedAtMs: null,
      settledAtMs: null,
    };
    await deps.orderStore.createOrder(order);

    const prepay = await deps.payProvider.createJsapiPrepay({
      orderNo,
      openid: emp.wxOpenid ?? `wx_${emp.empNo}`,
      amountFen: prepayAmountFen,
      description:
        principal.role === 'VISITOR'
          ? `通达集团访客充电预付(${charger.chargerCode})`
          : `通达集团员工充电预付(${charger.chargerCode})`,
    });

    return {
      orderNo,
      prepayAmountFen,
      payParams: prepay.jsapiPayParams,
      createdAtMs: nowMs,
    };
  });

  // 5. 微信支付回调（支持 APIv3 密文解密 与 本地 Mock 沙箱回调）
  app.post('/api/v1/wechat/pay-notify', async (request) => {
    const nowMs = getNow();
    if (deps.payProvider.mode === 'mock') {
      const body = parseWith(MockPayNotifySchema, request.body);
      const updated = await deps.orderLifecycle.onPaymentConfirmed(body.orderNo, body.wxTransactionId, nowMs);
      return { code: 'SUCCESS', orderNo: updated.orderNo, status: updated.status };
    }
    const key = deps.wechatApiV3Key ?? process.env.WECHAT_APIV3_KEY ?? '';
    if (!key) throw new HttpError(500, '未配置 WECHAT_APIV3_KEY');
    const body = parseWith(WechatV3NotifySchema, request.body);
    const plaintext = decryptWechatV3Resource({
      apiV3Key: key,
      ciphertext: body.resource.ciphertext,
      nonce: body.resource.nonce,
      associatedData: body.resource.associated_data,
    });
    const decoded = JSON.parse(plaintext) as {
      out_trade_no: string;
      transaction_id: string;
      trade_state: string;
    };
    if (decoded.trade_state === 'SUCCESS') {
      await deps.orderLifecycle.onPaymentConfirmed(decoded.out_trade_no, decoded.transaction_id, nowMs);
    }
    return { code: 'SUCCESS', message: '成功' };
  });

  // 6. 充电中实时看板轮询（每 5 秒）
  app.get('/api/v1/orders/:orderNo/live', async (request) => {
    const principal = assertRole(deps.resolvePrincipal(request), allRoles);
    const { orderNo } = request.params as { orderNo: string };
    const order = await deps.orderStore.getOrder(orderNo);
    if (!order) throw new HttpError(404, `未找到订单: ${orderNo}`);
    if (order.employeeId !== principal.operatorId && principal.role === 'EMPLOYEE') {
      throw new HttpError(403, '无权查看他人订单');
    }

    const charger = await deps.orderStore.findChargerByCode(order.chargerCode);
    const nowMs = getNow();
    const startKwh = new Decimal(order.startKwh ?? charger?.lastTotalKwh ?? '0.000');
    const currKwh = new Decimal(order.endKwh ?? charger?.lastTotalKwh ?? startKwh.toFixed(3));
    const chargedKwh = Decimal.max(currKwh.minus(startKwh), 0).toFixed(3);
    const durationSec =
      order.chargingStartedAtMs !== null
        ? Math.max(0, Math.floor(((order.endedAtMs ?? nowMs) - order.chargingStartedAtMs) / 1000))
        : 0;

    let estimatedFeeFen = order.bill?.actualAmountFen ?? 0;
    if (!order.bill && order.startKwh !== null) {
      const snaps = await deps.orderStore.getOrderSnapshots(order.orderNo);
      const preview = calculateTimeSlicedBill(
        order.chargingStartedAtMs ?? order.paidAtMs ?? nowMs,
        order.startKwh,
        nowMs,
        currKwh.toFixed(3),
        snaps,
        order.tariffSlots,
        order.prepayAmountFen
      );
      estimatedFeeFen = preview.actualAmountFen;
    }

    const currentSlot = matchTariffSlot(nowMs, order.tariffSlots);
    const refundingStatuses: OrderStatus[] = [
      'OPEN_FAILED_REFUNDING',
      'REFUNDED_ABNORMAL',
      'SETTLING',
      'COMPLETED',
    ];
    return {
      orderNo: order.orderNo,
      status: order.status,
      relayState: charger?.relayState ?? 'UNKNOWN',
      powerW: charger?.lastPowerW ?? 0,
      chargedKwh,
      durationSec,
      estimatedFeeFen,
      currentSlotCode: currentSlot.code,
      refunding: refundingStatuses.includes(order.status),
      message:
        order.status === 'PAID_OPENING'
          ? '正在远程合闸通电，请稍候…'
          : order.status === 'CHARGING'
            ? '充电进行中'
            : order.status === 'REFUNDED_ABNORMAL'
              ? '合闸超时，已自动全额原路退款'
              : order.status === 'COMPLETED'
                ? '充电已完成并触发原路退差'
                : '正在处理订单状态',
    };
  });

  // 7. 员工主动结束充电
  app.post('/api/v1/orders/:orderNo/stop', async (request) => {
    const principal = assertRole(deps.resolvePrincipal(request), allRoles);
    const { orderNo } = request.params as { orderNo: string };
    const order = await deps.orderStore.getOrder(orderNo);
    if (!order) throw new HttpError(404, `未找到订单: ${orderNo}`);
    if (order.employeeId !== principal.operatorId && principal.role === 'EMPLOYEE') {
      throw new HttpError(403, '无权操作他人订单');
    }
    await deps.orderLifecycle.requestStopCharging(orderNo, 'USER_CLICK', getNow());
    return { accepted: true };
  });

  // 8. 员工个人历史账单列表
  app.get('/api/v1/orders/mine', async (request) => {
    const principal = assertRole(deps.resolvePrincipal(request), allRoles);
    const orders = await deps.orderStore.listOrdersByEmployee(principal.operatorId);
    const items = await Promise.all(
      orders.map(async (o) => {
        const charger = await deps.orderStore.findChargerByCode(o.chargerCode);
        return {
          orderNo: o.orderNo,
          chargerCode: o.chargerCode,
          chargerName: charger?.chargerName ?? o.chargerCode,
          status: o.status,
          stopReason: o.stopReason,
          totalKwh: o.bill?.totalKwh ?? '0.000',
          pvKwh: o.bill?.pvKwh ?? '0.000',
          actualAmountFen: o.bill?.actualAmountFen ?? 0,
          refundAmountFen: o.bill?.refundAmountFen ?? 0,
          chargingStartedAt: o.chargingStartedAtMs ? new Date(o.chargingStartedAtMs).toISOString() : null,
          endedAt: o.endedAtMs ? new Date(o.endedAtMs).toISOString() : null,
          refundStatus: inferRefundStatus(o),
        };
      })
    );
    return { items };
  });

  // 9. 单个订单详情（含分段账单与退差状态）
  app.get('/api/v1/orders/:orderNo', async (request) => {
    const principal = assertRole(deps.resolvePrincipal(request), allRoles);
    const { orderNo } = request.params as { orderNo: string };
    const order = await deps.orderStore.getOrder(orderNo);
    if (!order) throw new HttpError(404, `未找到订单: ${orderNo}`);
    if (order.employeeId !== principal.operatorId && principal.role === 'EMPLOYEE') {
      throw new HttpError(403, '无权查看他人订单');
    }
    const charger = await deps.orderStore.findChargerByCode(order.chargerCode);
    return toOrderDetailDto(order, charger?.chargerName ?? order.chargerCode);
  });

  // 10. 管理员异常挂起单列表（SETTLE_PENDING_SYNC / STOPPING）
  app.get('/api/v1/admin/orders/abnormal', async (request) => {
    await assertPermission(deps.resolvePrincipal(request), 'order:settle', deps.checkPermission);
    const list = await deps.orderStore.listAbnormalOrders();
    const items = await Promise.all(
      list.map(async (o) => {
        const charger = await deps.orderStore.findChargerByCode(o.chargerCode);
        const emp = await deps.orderStore.findEmployeeById(o.employeeId);
        return {
          orderNo: o.orderNo,
          chargerCode: o.chargerCode,
          chargerName: charger?.chargerName ?? o.chargerCode,
          empNo: emp?.empNo ?? String(o.employeeId),
          empName: emp?.empName ?? '',
          startKwh: o.startKwh,
          lastReportedKwh: charger?.lastTotalKwh ?? null,
          prepayAmountFen: o.prepayAmountFen,
          startedAt: o.chargingStartedAtMs ? new Date(o.chargingStartedAtMs).toISOString() : null,
          suspendedAt: o.endedAtMs ? new Date(o.endedAtMs).toISOString() : null,
          reason: o.status === 'SETTLE_PENDING_SYNC' ? '断网等待稳态表底补报' : '分闸等待回执超时',
        };
      })
    );
    return { items, total: items.length };
  });

  // 11. 管理员手工补录表底核销异常单并触发原路退差
  app.post('/api/v1/admin/orders/:orderNo/settle', async (request) => {
    const principal = await assertPermission(
      deps.resolvePrincipal(request),
      'order:settle',
      deps.checkPermission
    );
    const { orderNo } = request.params as { orderNo: string };
    const body = parseWith(SettleAbnormalOrderSchema, request.body);
    const before = await deps.orderStore.getOrder(orderNo);
    if (!before) throw new HttpError(404, `未找到订单: ${orderNo}`);
    if (before.startKwh !== null && new Decimal(body.endKwh).lt(before.startKwh)) {
      throw new HttpError(400, `补录结束表底 ${body.endKwh} 不得小于起始表底 ${before.startKwh}`);
    }
    const settled = await deps.orderLifecycle.finalizeSettlementWithEndKwh(orderNo, body.endKwh, getNow());
    await deps.adminRepo.writeAuditLog({
      operatorId: principal.operatorId,
      actionType: 'MANUAL_REFUND',
      targetId: orderNo,
      beforeJson: { status: before.status, startKwh: before.startKwh },
      afterJson: {
        status: settled.status,
        endKwh: settled.endKwh,
        refundAmountFen: settled.bill?.refundAmountFen ?? 0,
        remark: body.remark,
      },
      clientIp: request.ip,
    });
    return {
      orderNo: settled.orderNo,
      status: settled.status,
      refundAmountFen: settled.bill?.refundAmountFen ?? 0,
    };
  });
}
