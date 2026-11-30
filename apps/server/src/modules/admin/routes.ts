import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { EmergencySwitchRequestSchema } from '@tdcharge/shared';
import {
  assertPermission,
  HttpError,
  type PermissionChecker,
  type PrincipalResolver,
} from '../auth/rbac.js';
import { parseWith } from '../http.js';
import type { AdminService } from './admin-service.js';

/** 应急拉合闸为高危操作：必须在请求体显式携带二次确认标记 */
export const EmergencySwitchConfirmSchema = EmergencySwitchRequestSchema.extend({
  confirm: z.literal(true, { errorMap: () => ({ message: '应急拉合闸必须二次确认（confirm=true）' }) }),
});
export type EmergencySwitchConfirm = z.infer<typeof EmergencySwitchConfirmSchema>;

export interface AdminRouteDeps {
  resolvePrincipal: PrincipalResolver;
  checkPermission?: PermissionChecker;
  service: AdminService;
}

export function registerAdminRoutes(app: FastifyInstance, deps: AdminRouteDeps): void {
  app.get('/api/v1/admin/chargers', async (request) => {
    await assertPermission(deps.resolvePrincipal(request), 'dashboard:view', deps.checkPermission);
    const chargers = await deps.service.listChargers();
    return { items: chargers, total: chargers.length };
  });

  app.post('/api/v1/admin/chargers/:chargerId/emergency-switch', async (request) => {
    const principal = await assertPermission(
      deps.resolvePrincipal(request),
      'charger:control',
      deps.checkPermission
    );
    const { chargerId } = request.params as { chargerId: string };
    const parsedId = Number(chargerId);
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      throw new HttpError(400, '非法的充电桩 ID');
    }
    const body = parseWith(EmergencySwitchConfirmSchema, request.body);
    return deps.service.emergencySwitch({
      chargerId: parsedId,
      action: body.action,
      reason: body.reason,
      operatorId: principal.operatorId,
      clientIp: request.ip,
    });
  });
}
