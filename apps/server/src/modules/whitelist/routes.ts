import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { EMPLOYEE_STATUSES, UpsertEmployeeRequestSchema } from '@tdcharge/shared';
import type { AdminRepository } from '../admin/admin-service.js';
import { assertPermission, type PermissionChecker, type PrincipalResolver } from '../auth/rbac.js';
import { parseWith } from '../http.js';
import {
  buildWhitelistTemplateCsv,
  buildWhitelistTemplateXlsx,
  type WhitelistService,
} from './whitelist-service.js';

const ListQuerySchema = z.object({
  keyword: z.string().trim().max(64).optional(),
  deptName: z.string().trim().max(64).optional(),
  status: z.enum(EMPLOYEE_STATUSES).optional(),
});

const ImportRequestSchema = z.object({
  fileName: z.string().trim().min(1).max(160),
  content: z.string().min(1),
});

export interface WhitelistRouteDeps {
  resolvePrincipal: PrincipalResolver;
  checkPermission?: PermissionChecker;
  auditRepo?: AdminRepository;
  service: WhitelistService;
}

export function registerWhitelistRoutes(app: FastifyInstance, deps: WhitelistRouteDeps): void {
  app.get('/api/v1/admin/whitelist', async (request) => {
    await assertPermission(deps.resolvePrincipal(request), 'whitelist:manage', deps.checkPermission);
    const query = parseWith(ListQuerySchema, request.query);
    const items = await deps.service.list(query);
    return { items, total: items.length };
  });

  app.post('/api/v1/admin/whitelist', async (request) => {
    const principal = await assertPermission(
      deps.resolvePrincipal(request),
      'whitelist:manage',
      deps.checkPermission
    );
    const body = parseWith(UpsertEmployeeRequestSchema, request.body);
    const created = await deps.service.create(body);
    await deps.auditRepo?.writeAuditLog({
      operatorId: principal.operatorId,
      actionType: 'WHITELIST_CHANGE',
      targetId: created.empNo,
      beforeJson: null,
      afterJson: {
        action: 'CREATE',
        empNo: created.empNo,
        empName: created.empName,
        role: created.role,
        operatorName: principal.empName,
        operatorAccount: principal.empNo,
      },
      clientIp: request.ip,
    });
    return created;
  });

  app.put('/api/v1/admin/whitelist/:empNo', async (request) => {
    const principal = await assertPermission(
      deps.resolvePrincipal(request),
      'whitelist:manage',
      deps.checkPermission
    );
    const { empNo } = request.params as { empNo: string };
    const body = parseWith(UpsertEmployeeRequestSchema, request.body);
    const updated = await deps.service.update(empNo, body);
    await deps.auditRepo?.writeAuditLog({
      operatorId: principal.operatorId,
      actionType: 'WHITELIST_CHANGE',
      targetId: empNo,
      beforeJson: null,
      afterJson: {
        action: 'UPDATE',
        empNo: updated.empNo,
        empName: updated.empName,
        role: updated.role,
        status: updated.status,
        operatorName: principal.empName,
        operatorAccount: principal.empNo,
      },
      clientIp: request.ip,
    });
    return updated;
  });

  app.delete('/api/v1/admin/whitelist/:empNo', async (request) => {
    const principal = await assertPermission(
      deps.resolvePrincipal(request),
      'whitelist:manage',
      deps.checkPermission
    );
    const { empNo } = request.params as { empNo: string };
    await deps.service.disable(empNo);
    await deps.auditRepo?.writeAuditLog({
      operatorId: principal.operatorId,
      actionType: 'WHITELIST_CHANGE',
      targetId: empNo,
      beforeJson: { status: 'ACTIVE' },
      afterJson: {
        action: 'DISABLE',
        status: 'DISABLED',
        operatorName: principal.empName,
        operatorAccount: principal.empNo,
      },
      clientIp: request.ip,
    });
    return { empNo, status: 'DISABLED' };
  });

  // 彻底删除员工（默认仅超级管理员 SUPER_ADMIN 拥有 whitelist:delete 权限）
  app.delete('/api/v1/admin/whitelist/:empNo/permanent', async (request) => {
    const principal = await assertPermission(
      deps.resolvePrincipal(request),
      'whitelist:delete',
      deps.checkPermission
    );
    const { empNo } = request.params as { empNo: string };
    const deleted = await deps.service.remove(empNo);
    await deps.auditRepo?.writeAuditLog({
      operatorId: principal.operatorId,
      actionType: 'WHITELIST_CHANGE',
      targetId: empNo,
      beforeJson: {
        empNo: deleted.empNo,
        empName: deleted.empName,
        phone: deleted.phone,
        deptName: deleted.deptName,
        role: deleted.role,
        status: deleted.status,
      },
      afterJson: {
        action: 'PERMANENT_DELETE',
        deleted: true,
        operatorName: principal.empName,
        operatorAccount: principal.empNo,
      },
      clientIp: request.ip,
    });
    return { empNo, deleted: true };
  });

  app.get('/api/v1/admin/whitelist/template.xlsx', async (request, reply) => {
    await assertPermission(deps.resolvePrincipal(request), 'whitelist:manage', deps.checkPermission);
    const bytes = buildWhitelistTemplateXlsx();
    return reply
      .header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('content-disposition', 'attachment; filename="whitelist-import-template.xlsx"')
      .send(Buffer.from(bytes));
  });

  app.get('/api/v1/admin/whitelist/template.csv', async (request, reply) => {
    await assertPermission(deps.resolvePrincipal(request), 'whitelist:manage', deps.checkPermission);
    const csv = buildWhitelistTemplateCsv();
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', 'attachment; filename="whitelist-import-template.csv"')
      .send(csv);
  });

  app.post('/api/v1/admin/whitelist/import', async (request) => {
    const principal = await assertPermission(
      deps.resolvePrincipal(request),
      'whitelist:manage',
      deps.checkPermission
    );
    const body = parseWith(ImportRequestSchema, request.body);
    const result = await deps.service.importFile(body);
    await deps.auditRepo?.writeAuditLog({
      operatorId: principal.operatorId,
      actionType: 'WHITELIST_CHANGE',
      targetId: `import:${body.fileName}`,
      beforeJson: null,
      afterJson: {
        action: 'BATCH_IMPORT',
        fileName: body.fileName,
        total: result.total,
        accepted: result.accepted,
        rejected: result.rejected,
        operatorName: principal.empName,
        operatorAccount: principal.empNo,
      },
      clientIp: request.ip,
    });
    return result;
  });
}
