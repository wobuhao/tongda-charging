import Fastify from 'fastify';
import { registerErrorHandler } from './modules/http.js';
import { createJwtPrincipalResolver } from './modules/auth/jwt.js';
import {
  createHeaderPrincipalResolver,
  HttpError,
  type PermissionChecker,
  type PrincipalResolver,
} from './modules/auth/rbac.js';
import { registerAdminRoutes } from './modules/admin/routes.js';
import { registerWhitelistRoutes } from './modules/whitelist/routes.js';
import { registerTariffRoutes } from './modules/tariff/routes.js';
import { registerReportRoutes } from './modules/report/routes.js';
import { registerCoreRoutes, type CoreRoutesDeps } from './modules/employee/routes.js';
import { registerPlatformRoutes } from './modules/platform/routes.js';
import type { PlatformRepository } from './modules/platform/platform-repository.js';
import type { AdminRepository, AdminService } from './modules/admin/admin-service.js';
import type { WhitelistService } from './modules/whitelist/whitelist-service.js';
import type { TariffService } from './modules/tariff/tariff-service.js';
import type { MonthlyReportExportService } from './modules/report/export-service.js';

/** 管理后台 API 依赖（仓储与驱动实现由应用装配层注入，便于单测与多环境切换） */
export interface AdminApiDependencies {
  resolvePrincipal?: PrincipalResolver;
  checkPermission?: PermissionChecker;
  auditRepo?: AdminRepository;
  platformRepo?: PlatformRepository;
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

  // 允许携带 Content-Type: application/json 的空请求体（如 DELETE / 无参 POST），避免 Fastify 报 FST_ERR_CTP_EMPTY_JSON_BODY
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const raw = typeof body === 'string' ? body.trim() : '';
    if (!raw) {
      done(null, undefined);
      return;
    }
    try {
      done(null, JSON.parse(raw));
    } catch {
      done(new HttpError(400, '请求体 JSON 格式不合法'));
    }
  });

  const jwtSecret = options.jwtSecret ?? process.env.JWT_SECRET ?? 'dev-only-jwt-secret-change-me';
  const defaultResolver =
    options.jwtSecret || process.env.NODE_ENV === 'production'
      ? createJwtPrincipalResolver(jwtSecret)
      : createHeaderPrincipalResolver();

  const platformRepo = options.adminApi?.platformRepo ?? options.coreApi?.platformRepo;
  const checkPermission: PermissionChecker | undefined =
    options.adminApi?.checkPermission ??
    options.coreApi?.checkPermission ??
    (platformRepo
      ? async (role, perm) => {
          const perms = await platformRepo.getRolePermissions(role);
          return perms.includes(perm);
        }
      : undefined);

  app.get('/api/health', async () => {
    return {
      status: 'ok',
      service: 'tdcharge-server',
      timestamp: new Date().toISOString(),
    };
  });

  if (options.adminApi) {
    const resolvePrincipal = options.adminApi.resolvePrincipal ?? defaultResolver;
    const auditRepo = options.adminApi.auditRepo ?? options.coreApi?.adminRepo;
    registerAdminRoutes(app, {
      resolvePrincipal,
      checkPermission,
      service: options.adminApi.adminService,
    });
    registerWhitelistRoutes(app, {
      resolvePrincipal,
      checkPermission,
      auditRepo,
      service: options.adminApi.whitelistService,
    });
    registerTariffRoutes(app, {
      resolvePrincipal,
      checkPermission,
      auditRepo,
      service: options.adminApi.tariffService,
    });
    registerReportRoutes(app, {
      resolvePrincipal,
      checkPermission,
      service: options.adminApi.reportService,
    });
  }

  if (options.coreApi) {
    const resolvePrincipal = options.coreApi.resolvePrincipal ?? createJwtPrincipalResolver(jwtSecret);
    registerCoreRoutes(app, {
      ...options.coreApi,
      jwtSecret,
      resolvePrincipal,
      checkPermission,
      platformRepo,
    });

    if (platformRepo && checkPermission) {
      registerPlatformRoutes(app, {
        jwtSecret,
        resolvePrincipal,
        checkPermission,
        platformRepo,
        adminRepo: options.coreApi.adminRepo,
        whitelistRepo: options.coreApi.whitelistRepo,
        tariffService: options.coreApi.tariffService,
        now: options.coreApi.now,
      });
    }
  }

  return app;
}
