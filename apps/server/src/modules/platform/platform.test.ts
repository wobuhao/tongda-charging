import { describe, expect, it } from 'vitest';
import { buildServer } from '../../app.js';
import { DriverRegistry } from '../../iot/index.js';
import { OrderLifecycleService } from '../../order/order-lifecycle.js';
import { InMemoryTongdaStore } from '../../runtime/in-memory-store.js';
import { IotRuntimeBridge } from '../../runtime/iot-bridge.js';
import { WechatPayMockProvider } from '../../wechat/pay-provider.js';
import { AdminService } from '../admin/admin-service.js';
import { createJwtPrincipalResolver } from '../auth/jwt.js';
import { MonthlyReportExportService } from '../report/export-service.js';
import { TariffService } from '../tariff/tariff-service.js';
import { WhitelistService } from '../whitelist/whitelist-service.js';

async function createTestApp() {
  const jwtSecret = 'test-platform-jwt-secret-32-chars!!';
  const store = await new InMemoryTongdaStore().seedDemoShowcase();
  const iotBridge = new IotRuntimeBridge(store, DriverRegistry.withDefaults(), {
    publish() {},
  });
  const payProvider = new WechatPayMockProvider();
  const orderLifecycle = new OrderLifecycleService(store, payProvider, iotBridge);
  const resolvePrincipal = createJwtPrincipalResolver(jwtSecret);
  const adminService = new AdminService(store, iotBridge);
  const whitelistService = new WhitelistService(store);
  const tariffService = new TariffService(store);
  const reportService = new MonthlyReportExportService(store);

  const app = buildServer({
    jwtSecret,
    logger: false,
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
  return { app, store };
}

describe('Platform RBAC, Audit Logs & Visitor Charging', () => {
  it('supports default super admin (admin/admin123), live RBAC updates, and audit logs', async () => {
    const { app } = await createTestApp();

    // 1. Default super admin login
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin/login',
      payload: { username: 'admin', password: 'admin123' },
    });
    expect(loginRes.statusCode).toBe(200);
    const loginBody = loginRes.json() as { token: string; role: string; permissions: string[] };
    expect(loginBody.role).toBe('SUPER_ADMIN');
    expect(loginBody.permissions).toContain('rbac:manage');

    const authHeader = { authorization: `Bearer ${loginBody.token}` };

    // 2. Create an OPERATOR account and verify RBAC enforcement
    const createAccRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/rbac/accounts',
      headers: authHeader,
      payload: {
        username: 'ops_zhao',
        displayName: '赵运维',
        role: 'OPERATOR',
        status: 'ACTIVE',
        password: 'opsPassword1',
      },
    });
    expect(createAccRes.statusCode).toBe(200);

    const opsLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin/login',
      payload: { username: 'ops_zhao', password: 'opsPassword1' },
    });
    expect(opsLogin.statusCode).toBe(200);
    const opsHeader = { authorization: `Bearer ${(opsLogin.json() as { token: string }).token}` };

    // OPERATOR cannot access tariff by default
    const deniedTariff = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/tariff',
      headers: opsHeader,
    });
    expect(deniedTariff.statusCode).toBe(403);

    // Super admin grants tariff:manage to OPERATOR dynamically
    const updateRole = await app.inject({
      method: 'PUT',
      url: '/api/v1/admin/rbac/roles/OPERATOR',
      headers: authHeader,
      payload: { permissions: ['dashboard:view', 'charger:control', 'tariff:manage'] },
    });
    expect(updateRole.statusCode).toBe(200);

    // OPERATOR can now access tariff immediately
    const allowedTariff = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/tariff',
      headers: opsHeader,
    });
    expect(allowedTariff.statusCode).toBe(200);

    // Audit logs captured logins & RBAC changes
    const auditRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/audit-logs?actionType=RBAC_UPDATE',
      headers: authHeader,
    });
    expect(auditRes.statusCode).toBe(200);
    expect((auditRes.json() as { items: unknown[] }).items.length).toBeGreaterThanOrEqual(2);
  });

  it('supports external visitor policy, pass codes, and visitor charging pricing', async () => {
    const { app } = await createTestApp();
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin/login',
      payload: { username: 'admin', password: 'admin123' },
    });
    const adminHeader = { authorization: `Bearer ${(loginRes.json() as { token: string }).token}` };

    // Configure visitor policy: require pass code, only TD-AC03 allowed, +40 fen surcharge
    const policyRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/admin/visitors/policy',
      headers: adminHeader,
      payload: {
        enabled: true,
        requirePassCode: true,
        pricingMode: 'SURCHARGE',
        surchargeFen: 40,
        flatPriceFen: 120,
        prepayAmountFen: 5000,
        maxDailyHours: 4,
        allowedChargerCodes: ['TD-AC03'],
      },
    });
    expect(policyRes.statusCode).toBe(200);

    // Without pass code -> rejected
    const noPass = await app.inject({
      method: 'POST',
      url: '/api/v1/visitor/auth',
      payload: { visitorName: '李访客', phone: '13911112222' },
    });
    expect(noPass.statusCode).toBe(403);

    // Issue pass code
    const passRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/visitors/passes',
      headers: adminHeader,
      payload: {
        visitorName: '李访客',
        phone: '13911112222',
        companyName: '来访客户A',
        plateNo: '川AD55555',
        allowedChargerCode: 'TD-AC03',
        validHours: 12,
        remark: '商务洽谈',
      },
    });
    expect(passRes.statusCode).toBe(200);
    const { passCode } = passRes.json() as { passCode: string };

    // Auth with valid pass code -> succeeds
    const authRes = await app.inject({
      method: 'POST',
      url: '/api/v1/visitor/auth',
      payload: { visitorName: '李访客', phone: '13911112222', passCode },
    });
    expect(authRes.statusCode).toBe(200);
    const visToken = (authRes.json() as { token: string }).token;
    const visHeader = { authorization: `Bearer ${visToken}` };

    // Disallowed charger TD-AC01 -> 403
    const deniedCharger = await app.inject({
      method: 'GET',
      url: '/api/v1/chargers/TD-AC01',
      headers: visHeader,
    });
    expect(deniedCharger.statusCode).toBe(403);

    // Allowed charger TD-AC03 -> 200 with visitor surcharge pricing (50+40=90, 90+40=130)
    const okCharger = await app.inject({
      method: 'GET',
      url: '/api/v1/chargers/TD-AC03',
      headers: visHeader,
    });
    expect(okCharger.statusCode).toBe(200);
    const chargerBody = okCharger.json() as { tariff: { timeSlots: Array<{ priceFen: number }> } };
    expect(chargerBody.tariff.timeSlots[0]?.priceFen).toBe(90);
    expect(chargerBody.tariff.timeSlots[1]?.priceFen).toBe(130);

    // Visitor can create charging order on TD-AC03
    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: visHeader,
      payload: { chargerCode: 'TD-AC03' },
    });
    expect(orderRes.statusCode).toBe(200);
    expect((orderRes.json() as { prepayAmountFen: number }).prepayAmountFen).toBe(5000);
  });

  it('supports department CRUD, employee rename cascade, and delete protection', async () => {
    const { app } = await createTestApp();
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin/login',
      payload: { username: 'admin', password: 'admin123' },
    });
    const adminHeader = { authorization: `Bearer ${(loginRes.json() as { token: string }).token}` };

    // Default departments seeded with employee counts
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/departments',
      headers: adminHeader,
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json() as { items: Array<{ id: number; deptCode: string; deptName: string; employeeCount: number }> };
    expect(listBody.items.length).toBeGreaterThanOrEqual(6);
    const prod = listBody.items.find((d) => d.deptName === '生产部');
    expect(prod?.employeeCount).toBe(1);

    // Deleting a department with employees is blocked (409)
    const delBlocked = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/departments/${prod!.id}`,
      headers: adminHeader,
    });
    expect(delBlocked.statusCode).toBe(409);

    // Renaming a department cascades to employees
    const renameRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/admin/departments/${prod!.id}`,
      headers: adminHeader,
      payload: {
        deptCode: prod!.deptCode,
        deptName: '智能制造部',
        leaderName: '张工',
        status: 'ACTIVE',
      },
    });
    expect(renameRes.statusCode).toBe(200);
    const wlRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/whitelist?deptName=' + encodeURIComponent('智能制造部'),
      headers: adminHeader,
    });
    expect((wlRes.json() as { items: unknown[] }).items).toHaveLength(1);

    // Creating and deleting an empty department succeeds
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/departments',
      headers: adminHeader,
      payload: { deptCode: 'DEPT_QA', deptName: '品控部', leaderName: '孙主管', sortOrder: 60 },
    });
    expect(createRes.statusCode).toBe(200);
    const createdId = (createRes.json() as { id: number }).id;

    const delOk = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/departments/${createdId}`,
      headers: adminHeader,
    });
    expect(delOk.statusCode).toBe(200);
  });

  it('grants permanent employee deletion to SUPER_ADMIN only by default', async () => {
    const { app } = await createTestApp();
    const superLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin/login',
      payload: { username: 'admin', password: 'admin123' },
    });
    const superHeader = { authorization: `Bearer ${(superLogin.json() as { token: string }).token}` };

    const adminLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/admin/login',
      payload: { username: 'TD999', password: 'tdcharge-admin' },
    });
    const adminHeader = { authorization: `Bearer ${(adminLogin.json() as { token: string }).token}` };

    // Regular ADMIN cannot permanently delete employee (403)
    const denied = await app.inject({
      method: 'DELETE',
      url: '/api/v1/admin/whitelist/TD003/permanent',
      headers: adminHeader,
    });
    expect(denied.statusCode).toBe(403);

    // SUPER_ADMIN can permanently delete employee (200)
    const allowed = await app.inject({
      method: 'DELETE',
      url: '/api/v1/admin/whitelist/TD003/permanent',
      headers: superHeader,
    });
    expect(allowed.statusCode).toBe(200);

    // Employee is gone
    const listAfter = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/whitelist?keyword=TD003',
      headers: superHeader,
    });
    expect((listAfter.json() as { items: unknown[] }).items).toHaveLength(0);
  });
});
