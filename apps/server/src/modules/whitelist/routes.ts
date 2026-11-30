import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { EMPLOYEE_STATUSES, UpsertEmployeeRequestSchema } from '@tdcharge/shared';
import { ADMIN_ONLY, assertRole, type PrincipalResolver } from '../auth/rbac.js';
import { parseWith } from '../http.js';
import type { WhitelistService } from './whitelist-service.js';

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
  service: WhitelistService;
}

export function registerWhitelistRoutes(app: FastifyInstance, deps: WhitelistRouteDeps): void {
  app.get('/api/v1/admin/whitelist', async (request) => {
    assertRole(deps.resolvePrincipal(request), ADMIN_ONLY);
    const query = parseWith(ListQuerySchema, request.query);
    const items = await deps.service.list(query);
    return { items, total: items.length };
  });

  app.post('/api/v1/admin/whitelist', async (request) => {
    assertRole(deps.resolvePrincipal(request), ADMIN_ONLY);
    const body = parseWith(UpsertEmployeeRequestSchema, request.body);
    return deps.service.create(body);
  });

  app.put('/api/v1/admin/whitelist/:empNo', async (request) => {
    assertRole(deps.resolvePrincipal(request), ADMIN_ONLY);
    const { empNo } = request.params as { empNo: string };
    const body = parseWith(UpsertEmployeeRequestSchema, request.body);
    return deps.service.update(empNo, body);
  });

  app.delete('/api/v1/admin/whitelist/:empNo', async (request) => {
    assertRole(deps.resolvePrincipal(request), ADMIN_ONLY);
    const { empNo } = request.params as { empNo: string };
    await deps.service.disable(empNo);
    return { empNo, status: 'DISABLED' };
  });

  app.post('/api/v1/admin/whitelist/import', async (request) => {
    assertRole(deps.resolvePrincipal(request), ADMIN_ONLY);
    const body = parseWith(ImportRequestSchema, request.body);
    return deps.service.importFile(body);
  });
}
