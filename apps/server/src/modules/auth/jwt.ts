import { createHmac, timingSafeEqual } from 'node:crypto';
import { EMPLOYEE_ROLES, type EmployeeRole } from '@tdcharge/shared';
import type { AuthenticatedPrincipal, PrincipalResolver } from './rbac.js';

export interface JwtPayload {
  sub: number;
  role: EmployeeRole;
  empNo: string;
  empName: string;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

/** 零依赖 HS256 JWT 签发（生产可无缝替换或保持统一密钥轮换） */
export function signJwt(
  principal: AuthenticatedPrincipal,
  secret: string,
  expiresInSec: number = 7 * 24 * 3600,
  nowSec: number = Math.floor(Date.now() / 1000)
): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload: JwtPayload = {
    sub: principal.operatorId,
    role: principal.role,
    empNo: principal.empNo,
    empName: principal.empName,
    iat: nowSec,
    exp: nowSec + expiresInSec,
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const signature = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${signature}`;
}

/** 校验 HS256 JWT 并返回已鉴权主体，过期或签名不匹配一律返回 null */
export function verifyJwt(
  token: string,
  secret: string,
  nowSec: number = Math.floor(Date.now() / 1000)
): AuthenticatedPrincipal | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts as [string, string, string];
  const expected = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(base64UrlDecode(body)) as Partial<JwtPayload>;
    if (
      typeof parsed.sub !== 'number' ||
      !Number.isInteger(parsed.sub) ||
      parsed.sub <= 0 ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= nowSec ||
      typeof parsed.role !== 'string' ||
      !(EMPLOYEE_ROLES as readonly string[]).includes(parsed.role)
    ) {
      return null;
    }
    return {
      operatorId: parsed.sub,
      role: parsed.role as EmployeeRole,
      empNo: typeof parsed.empNo === 'string' ? parsed.empNo : '',
      empName: typeof parsed.empName === 'string' ? parsed.empName : '',
    };
  } catch {
    return null;
  }
}

/** 生产级 Bearer JWT 鉴权解析器（替代开发期调试请求头） */
export function createJwtPrincipalResolver(secret: string): PrincipalResolver {
  return (request) => {
    const auth = request.headers.authorization;
    if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) return null;
    const token = auth.slice(7).trim();
    if (!token) return null;
    return verifyJwt(token, secret);
  };
}
