import type { FastifyInstance } from 'fastify';
import { UpdateTariffRequestSchema } from '@tdcharge/shared';
import type { AdminRepository } from '../admin/admin-service.js';
import { assertPermission, type PermissionChecker, type PrincipalResolver } from '../auth/rbac.js';
import { parseWith } from '../http.js';
import type { TariffService } from './tariff-service.js';

export interface TariffRouteDeps {
  resolvePrincipal: PrincipalResolver;
  checkPermission?: PermissionChecker;
  auditRepo?: AdminRepository;
  service: TariffService;
}

/** 光伏分时电价查询与版本化更新（写操作强制 24h 全覆盖校验并记录审计日志） */
export function registerTariffRoutes(app: FastifyInstance, deps: TariffRouteDeps): void {
  app.get('/api/v1/admin/tariff', async (request) => {
    await assertPermission(deps.resolvePrincipal(request), 'tariff:manage', deps.checkPermission);
    const [active, versions] = await Promise.all([deps.service.getActive(), deps.service.listVersions()]);
    return { active, versions };
  });

  app.put('/api/v1/admin/tariff', async (request) => {
    const principal = await assertPermission(
      deps.resolvePrincipal(request),
      'tariff:manage',
      deps.checkPermission
    );
    const body = parseWith(UpdateTariffRequestSchema, request.body);
    const before = await deps.service.getActive();
    const active = await deps.service.updateVersion(body, principal.operatorId);
    await deps.auditRepo?.writeAuditLog({
      operatorId: principal.operatorId,
      actionType: 'TARIFF_UPDATE',
      targetId: `tariff_v${active.versionNo}`,
      beforeJson: before
        ? { versionNo: before.versionNo, defaultPrepayFen: before.defaultPrepayFen, timeSlots: before.timeSlots }
        : null,
      afterJson: {
        versionNo: active.versionNo,
        defaultPrepayFen: active.defaultPrepayFen,
        timeSlots: active.timeSlots,
        operatorName: principal.empName,
        operatorAccount: principal.empNo,
      },
      clientIp: request.ip,
    });
    return { active };
  });
}
