import type { FastifyRequest } from 'fastify';
import type { EmployeeRole } from '@tdcharge/shared';

/** 管理端仅 ADMIN 可操作（设备应急拉合闸、白名单维护、电价配置） */
export const ADMIN_ONLY: readonly EmployeeRole[] = ['ADMIN'];

/** 财务报表含资金敏感信息，ADMIN 与 FINANCE 均可查看/导出 */
export const FINANCE_VIEWPORTS: readonly EmployeeRole[] = ['ADMIN', 'FINANCE'];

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
    if (rawRole !== 'EMPLOYEE' && rawRole !== 'ADMIN' && rawRole !== 'FINANCE') return null;
    return {
      operatorId,
      role: rawRole,
      empNo: typeof headers['x-emp-no'] === 'string' ? headers['x-emp-no'] : '',
      empName: typeof headers['x-emp-name'] === 'string' ? headers['x-emp-name'] : '',
    };
  };
}
