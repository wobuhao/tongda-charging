import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  CreateVisitorPassRequestSchema,
  UpdateRolePermissionsRequestSchema,
  UpsertAdminAccountRequestSchema,
  UpsertDepartmentRequestSchema,
  VisitorAuthRequestSchema,
  VisitorPolicySchema,
  type TariffSlot,
  type VisitorPolicyDto,
} from '@tdcharge/shared';
import type { AdminRepository } from '../admin/admin-service.js';
import { signJwt } from '../auth/jwt.js';
import { hashPassword } from '../auth/password.js';
import {
  assertPermission,
  HttpError,
  type PermissionChecker,
  type PrincipalResolver,
} from '../auth/rbac.js';
import { parseWith } from '../http.js';
import type { TariffService } from '../tariff/tariff-service.js';
import type { WhitelistRepository } from '../whitelist/whitelist-service.js';
import type { PlatformRepository } from './platform-repository.js';

export interface PlatformRouteDeps {
  jwtSecret: string;
  resolvePrincipal: PrincipalResolver;
  checkPermission: PermissionChecker;
  platformRepo: PlatformRepository;
  adminRepo: AdminRepository;
  whitelistRepo: WhitelistRepository;
  tariffService: TariffService;
  now?: () => number;
}

const AuditQuerySchema = z.object({
  actionType: z.string().trim().max(32).optional(),
  keyword: z.string().trim().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

const PassQuerySchema = z.object({
  status: z.string().trim().max(16).optional(),
  keyword: z.string().trim().max(64).optional(),
});

/** 根据访客电价策略将员工分时电价转换为外来人员适用电价 */
export function buildVisitorTariffSlots(
  employeeSlots: TariffSlot[],
  policy: VisitorPolicyDto
): TariffSlot[] {
  if (policy.pricingMode === 'FLAT') {
    return [
      {
        code: 'VISITOR_FLAT',
        label: '外来访客统一电价',
        start: '00:00',
        end: '00:00',
        priceFen: policy.flatPriceFen,
      },
    ];
  }
  return employeeSlots.map((slot) => ({
    ...slot,
    label: `${slot.label}（访客）`,
    priceFen: slot.priceFen + policy.surchargeFen,
  }));
}

export function registerPlatformRoutes(app: FastifyInstance, deps: PlatformRouteDeps): void {
  const getNow = deps.now ?? (() => Date.now());

  // 当前登录会话与实时权限列表
  app.get('/api/v1/auth/me', async (request) => {
    const principal = deps.resolvePrincipal(request);
    if (!principal) throw new HttpError(401, '未登录或登录状态已失效');
    const permissions = await deps.platformRepo.getRolePermissions(principal.role);
    // 后台账号以后台表最新 displayName 为准，刷新页面无需重新登录即生效；
    // 员工登录查无后台账号时沿用 token 中的 empName
    const adminAccount = await deps.platformRepo.findAdminAccountByUsername(principal.empNo);
    return {
      operatorId: principal.operatorId,
      empNo: principal.empNo,
      empName: adminAccount?.displayName ?? principal.empName,
      role: principal.role,
      permissions,
    };
  });

  // 操作日志查询
  app.get('/api/v1/admin/audit-logs', async (request) => {
    await assertPermission(deps.resolvePrincipal(request), 'audit:view', deps.checkPermission);
    const query = parseWith(AuditQuerySchema, request.query);
    const items = await deps.platformRepo.listAuditLogs(query);
    return { items, total: items.length };
  });

  // 角色权限配置查询与保存
  app.get('/api/v1/admin/rbac/roles', async (request) => {
    await assertPermission(deps.resolvePrincipal(request), 'rbac:manage', deps.checkPermission);
    const items = await deps.platformRepo.listRoles();
    return { items, total: items.length };
  });

  app.put('/api/v1/admin/rbac/roles/:roleCode', async (request) => {
    const principal = await assertPermission(deps.resolvePrincipal(request), 'rbac:manage', deps.checkPermission);
    const { roleCode } = request.params as { roleCode: string };
    const body = parseWith(UpdateRolePermissionsRequestSchema, request.body);
    const beforeList = await deps.platformRepo.listRoles();
    const before = beforeList.find((r) => r.roleCode === roleCode) ?? null;
    const updated = await deps.platformRepo.updateRolePermissions(roleCode, body);
    await deps.adminRepo.writeAuditLog({
      operatorId: principal.operatorId,
      actionType: 'RBAC_UPDATE',
      targetId: `role:${roleCode}`,
      beforeJson: before ? { permissions: before.permissions } : null,
      afterJson: {
        roleCode,
        permissions: updated.permissions,
        operatorName: principal.empName,
        operatorAccount: principal.empNo,
      },
      clientIp: request.ip,
    });
    return updated;
  });

  // 后台管理员账号管理
  app.get('/api/v1/admin/rbac/accounts', async (request) => {
    await assertPermission(deps.resolvePrincipal(request), 'rbac:manage', deps.checkPermission);
    const items = await deps.platformRepo.listAdminAccounts();
    return { items, total: items.length };
  });

  app.post('/api/v1/admin/rbac/accounts', async (request) => {
    const principal = await assertPermission(deps.resolvePrincipal(request), 'rbac:manage', deps.checkPermission);
    const body = parseWith(UpsertAdminAccountRequestSchema, request.body);
    const existing = await deps.platformRepo.findAdminAccountByUsername(body.username);
    if (existing) throw new HttpError(409, `后台账号 ${body.username} 已存在`);
    if (!body.password) throw new HttpError(400, '新建后台账号必须填写初始密码');
    const created = await deps.platformRepo.upsertAdminAccount(body, hashPassword(body.password));
    await deps.adminRepo.writeAuditLog({
      operatorId: principal.operatorId,
      actionType: 'RBAC_UPDATE',
      targetId: `account:${created.username}`,
      beforeJson: null,
      afterJson: {
        username: created.username,
        displayName: created.displayName,
        role: created.role,
        status: created.status,
        operatorName: principal.empName,
        operatorAccount: principal.empNo,
      },
      clientIp: request.ip,
    });
    return created;
  });

  app.put('/api/v1/admin/rbac/accounts/:username', async (request) => {
    const principal = await assertPermission(deps.resolvePrincipal(request), 'rbac:manage', deps.checkPermission);
    const { username } = request.params as { username: string };
    const body = parseWith(UpsertAdminAccountRequestSchema, { ...(request.body as object), username });
    const before = await deps.platformRepo.findAdminAccountByUsername(username);
    if (!before) throw new HttpError(404, `未找到后台账号: ${username}`);
    const nextHash = body.password ? hashPassword(body.password) : undefined;
    const updated = await deps.platformRepo.upsertAdminAccount(body, nextHash);
    await deps.adminRepo.writeAuditLog({
      operatorId: principal.operatorId,
      actionType: 'RBAC_UPDATE',
      targetId: `account:${username}`,
      beforeJson: { displayName: before.displayName, role: before.role, status: before.status },
      afterJson: {
        displayName: updated.displayName,
        role: updated.role,
        status: updated.status,
        passwordChanged: Boolean(body.password),
        operatorName: principal.empName,
        operatorAccount: principal.empNo,
      },
      clientIp: request.ip,
    });
    return updated;
  });

  // 外来人员充电策略配置
  app.get('/api/v1/admin/visitors/policy', async (request) => {
    await assertPermission(deps.resolvePrincipal(request), 'visitor:manage', deps.checkPermission);
    const [policy, activeTariff] = await Promise.all([
      deps.platformRepo.getVisitorPolicy(),
      deps.tariffService.getActive(),
    ]);
    return {
      policy,
      previewSlots: activeTariff ? buildVisitorTariffSlots(activeTariff.timeSlots, policy) : [],
    };
  });

  app.put('/api/v1/admin/visitors/policy', async (request) => {
    const principal = await assertPermission(deps.resolvePrincipal(request), 'visitor:manage', deps.checkPermission);
    const body = parseWith(VisitorPolicySchema, request.body);
    const before = await deps.platformRepo.getVisitorPolicy();
    const updated = await deps.platformRepo.updateVisitorPolicy(body);
    const activeTariff = await deps.tariffService.getActive();
    await deps.adminRepo.writeAuditLog({
      operatorId: principal.operatorId,
      actionType: 'VISITOR_CONFIG',
      targetId: 'visitor_policy',
      beforeJson: before,
      afterJson: {
        ...updated,
        operatorName: principal.empName,
        operatorAccount: principal.empNo,
      },
      clientIp: request.ip,
    });
    return {
      policy: updated,
      previewSlots: activeTariff ? buildVisitorTariffSlots(activeTariff.timeSlots, updated) : [],
    };
  });

  // 外来访客临时通行证管理
  app.get('/api/v1/admin/visitors/passes', async (request) => {
    await assertPermission(deps.resolvePrincipal(request), 'visitor:manage', deps.checkPermission);
    const query = parseWith(PassQuerySchema, request.query);
    const items = await deps.platformRepo.listVisitorPasses(query);
    return { items, total: items.length };
  });

  app.post('/api/v1/admin/visitors/passes', async (request) => {
    const principal = await assertPermission(deps.resolvePrincipal(request), 'visitor:manage', deps.checkPermission);
    const body = parseWith(CreateVisitorPassRequestSchema, request.body);
    const created = await deps.platformRepo.createVisitorPass(body, principal.empNo || principal.empName);
    await deps.adminRepo.writeAuditLog({
      operatorId: principal.operatorId,
      actionType: 'VISITOR_PASS',
      targetId: created.passCode,
      beforeJson: null,
      afterJson: {
        passCode: created.passCode,
        visitorName: created.visitorName,
        phone: created.phone,
        companyName: created.companyName,
        allowedChargerCode: created.allowedChargerCode,
        expiresAt: created.expiresAt,
        operatorName: principal.empName,
        operatorAccount: principal.empNo,
      },
      clientIp: request.ip,
    });
    return created;
  });

  app.post('/api/v1/admin/visitors/passes/:passCode/revoke', async (request) => {
    const principal = await assertPermission(deps.resolvePrincipal(request), 'visitor:manage', deps.checkPermission);
    const { passCode } = request.params as { passCode: string };
    const updated = await deps.platformRepo.revokeVisitorPass(passCode);
    await deps.adminRepo.writeAuditLog({
      operatorId: principal.operatorId,
      actionType: 'VISITOR_PASS',
      targetId: updated.passCode,
      beforeJson: { status: 'ACTIVE' },
      afterJson: {
        status: 'REVOKED',
        visitorName: updated.visitorName,
        operatorName: principal.empName,
        operatorAccount: principal.empNo,
      },
      clientIp: request.ip,
    });
    return updated;
  });

  // 外来人员公开扫码鉴权（自助登记或核验通行码，签发 24h VISITOR JWT）
  app.post('/api/v1/visitor/auth', async (request) => {
    const body = parseWith(VisitorAuthRequestSchema, request.body);
    const policy = await deps.platformRepo.getVisitorPolicy();
    if (!policy.enabled) {
      throw new HttpError(403, '园区当前暂未对外来人员开放充电服务，请联系门岗或行政管理员');
    }

    let companyName = '外来访客';
    let boundChargerCode: string | null = null;
    if (policy.requirePassCode || body.passCode) {
      const rawCode = body.passCode?.trim();
      if (!rawCode) {
        throw new HttpError(403, '园区已开启访客通行码核验，请向行政/门岗获取临时充电通行码');
      }
      const pass = await deps.platformRepo.findVisitorPassByCode(rawCode);
      if (!pass) throw new HttpError(403, `未找到访客通行码: ${rawCode}`);
      if (pass.status === 'REVOKED') throw new HttpError(403, '该访客通行码已被管理员撤销');
      if (pass.status === 'EXPIRED' || new Date(pass.expiresAt).getTime() < getNow()) {
        throw new HttpError(403, '该访客通行码已过期，请联系管理员重新发放');
      }
      if (pass.phone && pass.phone !== body.phone) {
        throw new HttpError(403, '手机号与访客通行码登记信息不匹配');
      }
      companyName = pass.companyName || '外来访客';
      boundChargerCode = pass.allowedChargerCode;
    }

    const digits = body.phone.replace(/\D/g, '');
    const visitorEmpNo = `VIS_${digits.slice(-8) || 'GUEST'}`;
    const existingByPhone = await deps.whitelistRepo.findByPhone(body.phone);
    const visitorRecord = existingByPhone
      ? existingByPhone
      : await deps.whitelistRepo.upsert({
          empNo: visitorEmpNo,
          empName: body.visitorName,
          phone: body.phone,
          deptName: companyName,
          plateNo: body.plateNo ?? null,
          role: 'VISITOR',
          status: 'ACTIVE',
        });

    const token = signJwt(
      {
        operatorId: visitorRecord.id,
        role: 'VISITOR',
        empNo: visitorRecord.empNo,
        empName: visitorRecord.empName,
      },
      deps.jwtSecret,
      24 * 3600
    );

    const activeTariff = await deps.tariffService.getActive();
    const visitorSlots = activeTariff ? buildVisitorTariffSlots(activeTariff.timeSlots, policy) : [];
    const allowedChargers = boundChargerCode
      ? policy.allowedChargerCodes.filter((c) => c === boundChargerCode)
      : policy.allowedChargerCodes;

    return {
      token,
      profile: {
        empNo: visitorRecord.empNo,
        empName: visitorRecord.empName,
        phone: visitorRecord.phone,
        companyName: visitorRecord.deptName,
        plateNo: visitorRecord.plateNo,
        role: 'VISITOR' as const,
      },
      policy: {
        prepayAmountFen: policy.prepayAmountFen,
        maxDailyHours: policy.maxDailyHours,
        allowedChargerCodes: allowedChargers,
        timeSlots: visitorSlots,
      },
    };
  });

  // 部门管理 CRUD（与员工白名单共用 whitelist:manage 权限，变更写入 DEPT_CHANGE 审计日志）
  app.get('/api/v1/admin/departments', async (request) => {
    await assertPermission(deps.resolvePrincipal(request), 'whitelist:manage', deps.checkPermission);
    const query = parseWith(PassQuerySchema, request.query);
    const items = await deps.platformRepo.listDepartments(query);
    return { items, total: items.length };
  });

  app.post('/api/v1/admin/departments', async (request) => {
    const principal = await assertPermission(
      deps.resolvePrincipal(request),
      'whitelist:manage',
      deps.checkPermission
    );
    const body = parseWith(UpsertDepartmentRequestSchema, request.body);
    const created = await deps.platformRepo.createDepartment(body);
    await deps.adminRepo.writeAuditLog({
      operatorId: principal.operatorId,
      actionType: 'DEPT_CHANGE',
      targetId: `dept:${created.deptCode}`,
      beforeJson: null,
      afterJson: {
        action: 'CREATE',
        deptCode: created.deptCode,
        deptName: created.deptName,
        leaderName: created.leaderName,
        operatorName: principal.empName,
        operatorAccount: principal.empNo,
      },
      clientIp: request.ip,
    });
    return created;
  });

  app.put('/api/v1/admin/departments/:id', async (request) => {
    const principal = await assertPermission(
      deps.resolvePrincipal(request),
      'whitelist:manage',
      deps.checkPermission
    );
    const { id } = request.params as { id: string };
    const parsedId = Number(id);
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      throw new HttpError(400, '非法的部门 ID');
    }
    const body = parseWith(UpsertDepartmentRequestSchema, request.body);
    const updated = await deps.platformRepo.updateDepartment(parsedId, body);
    await deps.adminRepo.writeAuditLog({
      operatorId: principal.operatorId,
      actionType: 'DEPT_CHANGE',
      targetId: `dept:${updated.deptCode}`,
      beforeJson: null,
      afterJson: {
        action: 'UPDATE',
        deptCode: updated.deptCode,
        deptName: updated.deptName,
        status: updated.status,
        operatorName: principal.empName,
        operatorAccount: principal.empNo,
      },
      clientIp: request.ip,
    });
    return updated;
  });

  app.delete('/api/v1/admin/departments/:id', async (request) => {
    const principal = await assertPermission(
      deps.resolvePrincipal(request),
      'whitelist:manage',
      deps.checkPermission
    );
    const { id } = request.params as { id: string };
    const parsedId = Number(id);
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      throw new HttpError(400, '非法的部门 ID');
    }
    await deps.platformRepo.deleteDepartment(parsedId);
    await deps.adminRepo.writeAuditLog({
      operatorId: principal.operatorId,
      actionType: 'DEPT_CHANGE',
      targetId: `dept_id:${parsedId}`,
      beforeJson: null,
      afterJson: {
        action: 'DELETE',
        id: parsedId,
        operatorName: principal.empName,
        operatorAccount: principal.empNo,
      },
      clientIp: request.ip,
    });
    return { id: parsedId, deleted: true };
  });
}
