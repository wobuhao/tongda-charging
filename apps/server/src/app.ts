import Fastify from 'fastify';
import { registerErrorHandler } from './modules/http.js';
import { createJwtPrincipalResolver } from './modules/auth/jwt.js';
import { createHeaderPrincipalResolver, type PrincipalResolver } from './modules/auth/rbac.js';
import { registerAdminRoutes } from './modules/admin/routes.js';
import { registerWhitelistRoutes } from './modules/whitelist/routes.js';
import { registerTariffRoutes } from './modules/tariff/routes.js';
import { registerReportRoutes } from './modules/report/routes.js';
import { registerCoreRoutes, type CoreRoutesDeps } from './modules/employee/routes.js';
import type { AdminService } from './modules/admin/admin-service.js';
import type { WhitelistService } from './modules/whitelist/whitelist-service.js';
import type { TariffService } from './modules/tariff/tariff-service.js';
import type { MonthlyReportExportService } from './modules/report/export-service.js';

/** 管理后台 API 依赖（仓储与驱动实现由应用装配层注入，便于单测与多环境切换） */
export interface AdminApiDependencies {
  resolvePrincipal?: PrincipalResolver;
  adminService: AdminService;
  whitelistService: WhitelistService;
  tariffService: TariffService;
  reportService: MonthlyReportExportService;
}

export interface BuildServerOptions {
  jwtSecret?: string;
  adminApi?: AdminApiDependencies;
  coreApi?: Omit<CoreRoutesDeps, 'resolvePrincipal' | 'jwtSecret'> & {
    resolvePrincipal?: PrincipalResolver;
  };
  logger?: boolean;
}

export function buildServer(options: BuildServerOptions = {}) {
  const app = Fastify({ logger: options.logger ?? true });
  registerErrorHandler(app);

  const jwtSecret = options.jwtSecret ?? process.env.JWT_SECRET ?? 'dev-only-jwt-secret-change-me';
  const defaultResolver =
    options.jwtSecret || process.env.NODE_ENV === 'production'
      ? createJwtPrincipalResolver(jwtSecret)
      : createHeaderPrincipalResolver();

  app.get('/api/health', async () => {
    return {
      status: 'ok',
      service: 'tdcharge-server',
      timestamp: new Date().toISOString(),
    };
  });

  if (options.adminApi) {
    const resolvePrincipal = options.adminApi.resolvePrincipal ?? defaultResolver;
    registerAdminRoutes(app, { resolvePrincipal, service: options.adminApi.adminService });
    registerWhitelistRoutes(app, { resolvePrincipal, service: options.adminApi.whitelistService });
    registerTariffRoutes(app, { resolvePrincipal, service: options.adminApi.tariffService });
    registerReportRoutes(app, { resolvePrincipal, service: options.adminApi.reportService });
  }

  if (options.coreApi) {
    const resolvePrincipal = options.coreApi.resolvePrincipal ?? createJwtPrincipalResolver(jwtSecret);
    registerCoreRoutes(app, {
      ...options.coreApi,
      jwtSecret,
      resolvePrincipal,
    });
  }

  return app;
}
