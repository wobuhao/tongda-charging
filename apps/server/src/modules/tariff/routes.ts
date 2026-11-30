import type { FastifyInstance } from 'fastify';
import { UpdateTariffRequestSchema } from '@tdcharge/shared';
import { ADMIN_ONLY, assertRole, type PrincipalResolver } from '../auth/rbac.js';
import { parseWith } from '../http.js';
import type { TariffService } from './tariff-service.js';

export interface TariffRouteDeps {
  resolvePrincipal: PrincipalResolver;
  service: TariffService;
}

/** 光伏分时电价查询与版本化更新（仅 ADMIN 可写，写操作强制 24h 全覆盖校验） */
export function registerTariffRoutes(app: FastifyInstance, deps: TariffRouteDeps): void {
  app.get('/api/v1/admin/tariff', async (request) => {
    assertRole(deps.resolvePrincipal(request), ADMIN_ONLY);
    const [active, versions] = await Promise.all([deps.service.getActive(), deps.service.listVersions()]);
    return { active, versions };
  });

  app.put('/api/v1/admin/tariff', async (request) => {
    const principal = assertRole(deps.resolvePrincipal(request), ADMIN_ONLY);
    const body = parseWith(UpdateTariffRequestSchema, request.body);
    const active = await deps.service.updateVersion(body, principal.operatorId);
    return { active };
  });
}
