import type { FastifyRequest } from 'fastify';
import {
  DEFAULT_ROLE_PERMISSIONS,
  EMPLOYEE_ROLES,
  type AdminPermission,
  type EmployeeRole,
} from '@tdcharge/shared';

/** 管理端仅 SUPER_ADMIN / ADMIN 可操作（默认回退列表） */
export const ADMIN_ONLY: readonly EmployeeRole[] = ['SUPER_ADMIN', 'ADMIN'];

/** 财务报表含资金敏感信息，SUPER_ADMIN / ADMIN / FINANCE 均可查看/导出 */
export const FINANCE_VIEWPORTS: readonly EmployeeRole[] = ['SUPER_ADMIN', 'ADMIN', 'FINANCE'];

/** 仅超级管理员可访问的角色权限与账号管理 */
export const SUPER_ADMIN_ONLY: readonly EmployeeRole[] = ['SUPER_ADMIN'];

/** 动态权限校验器（优先读取数据库持久化的角色权限配置） */
export type PermissionChecker = (role: EmployeeRole, permission: AdminPermission) => Promise<boolean>;

/** 已鉴权主体（由 JWT 校验或本地调试解析器注入） */
export interface AuthenticatedPrincipal {
  operatorId: number;
  role: EmployeeRole;
  empNo: string;
  empName: string;
}

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function hasRole(
  principal: AuthenticatedPrincipal | null | undefined,
  allowed: readonly EmployeeRole[]
): boolean {
  return principal !== null && principal !== undefined && allowed.includes(principal.role);
}

/** 断言访问主体存在且角色命中白名单，否则抛出标准 401/403 */
export function assertRole(
  principal: AuthenticatedPrincipal | null | undefined,
  allowed: readonly EmployeeRole[]
): AuthenticatedPrincipal {
  if (!principal) throw new HttpError(401, '未登录或登录状态已失效');
  if (!allowed.includes(principal.role)) {
    throw new HttpError(403, `当前角色 ${principal.role} 无权访问该资源`);
  }
  return principal;
}

/** 断言访问主体拥有指定细粒度权限（支持数据库实时权限矩阵，无注入时回退默认矩阵） */
export async function assertPermission(
  principal: AuthenticatedPrincipal | null | undefined,
  permission: AdminPermission,
  checker?: PermissionChecker
): Promise<AuthenticatedPrincipal> {
  if (!principal) throw new HttpError(401, '未登录或登录状态已失效');
  if (principal.role === 'SUPER_ADMIN') return principal;
  const allowed = checker
    ? await checker(principal.role, permission)
    : (DEFAULT_ROLE_PERMISSIONS[principal.role] ?? []).includes(permission);
  if (!allowed) {
    throw new HttpError(403, `当前角色 ${principal.role} 缺少权限 ${permission}`);
  }
  return principal;
}

/** 从请求上下文解析已鉴权主体（生产环境对接 JWT；此处保持可替换的端口） */
export type PrincipalResolver = (request: FastifyRequest) => AuthenticatedPrincipal | null;

/**
 * 本地开发/联调用请求头解析器：`x-operator-id`、`x-operator-role`、`x-emp-no`、`x-emp-name`。
 * 生产部署时由 JWT 校验中间件替换，模块内业务代码无需改动。
 */
export function createHeaderPrincipalResolver(): PrincipalResolver {
  return (request) => {
    const headers = request.headers;
    const rawId = headers['x-operator-id'];
    const rawRole = headers['x-operator-role'];
    if (typeof rawId !== 'string' || typeof rawRole !== 'string') return null;
    const operatorId = Number(rawId);
    if (!Number.isInteger(operatorId) || operatorId <= 0) return null;
    if (!(EMPLOYEE_ROLES as readonly string[]).includes(rawRole)) return null;
    return {
      operatorId,
      role: rawRole as EmployeeRole,
      empNo: typeof headers['x-emp-no'] === 'string' ? headers['x-emp-no'] : '',
      empName: typeof headers['x-emp-name'] === 'string' ? headers['x-emp-name'] : '',
    };
  };
}
