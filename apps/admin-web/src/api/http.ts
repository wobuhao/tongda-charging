import {
  API_V1_PREFIX,
  DEFAULT_ROLE_PERMISSIONS,
  type AdminPermission,
  type EmployeeRole,
} from '@tdcharge/shared';

/** 登录态存储键 */
export const TOKEN_STORAGE_KEY = 'tdcharge.admin.token';
const SESSION_STORAGE_KEY = 'tdcharge.admin.session';

/** 后台登录会话 */
export interface AdminSession {
  token: string;
  username?: string;
  empNo: string;
  empName: string;
  role: EmployeeRole;
  deptName?: string;
  permissions?: AdminPermission[];
}

export function getSessionPermissions(session: AdminSession | null): readonly AdminPermission[] {
  if (!session) return [];
  if (session.role === 'SUPER_ADMIN') return DEFAULT_ROLE_PERMISSIONS.SUPER_ADMIN ?? [];
  if (Array.isArray(session.permissions)) return session.permissions;
  return DEFAULT_ROLE_PERMISSIONS[session.role] ?? [];
}

export function hasSessionPermission(
  session: AdminSession | null,
  permission: AdminPermission
): boolean {
  return getSessionPermissions(session).includes(permission);
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/** API 基址：生产由构建环境注入，开发态走 Vite 代理 */
export function apiBaseUrl(): string {
  const configured = import.meta.env?.VITE_API_BASE_URL;
  return configured && configured.length > 0 ? configured : API_V1_PREFIX;
}

function resolveApiUrl(path: string): string {
  const base = apiBaseUrl().replace(/\/$/, '');
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  if (base === API_V1_PREFIX && path.startsWith(`${API_V1_PREFIX}/`)) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export function getToken(): string | null {
  const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
  return raw && raw.length > 0 ? raw : null;
}

export function loadSession(): AdminSession | null {
  const raw = localStorage.getItem(SESSION_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AdminSession>;
    return typeof parsed.empNo === 'string' && typeof parsed.role === 'string'
      ? (parsed as AdminSession)
      : null;
  } catch {
    return null;
  }
}

export function saveSession(session: AdminSession | null): void {
  if (session) {
    localStorage.setItem(TOKEN_STORAGE_KEY, session.token);
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(SESSION_STORAGE_KEY);
  }
}

export interface HttpRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  auth?: boolean;
  timeoutMs?: number;
}

/** 统一请求封装：Bearer JWT + 超时 + 错误归一化 */
export async function httpRequest<T>(path: string, options: HttpRequestOptions = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);

  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const token = getToken();
  if (options.auth !== false && token) headers.Authorization = `Bearer ${token}`;

  try {
    const response = await fetch(resolveApiUrl(path), {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });

    if (response.status === 401) saveSession(null);

    const payload = (await response.json().catch(() => null)) as { message?: string } | null;
    if (!response.ok) {
      throw new HttpError(response.status, payload?.message ?? `请求失败（HTTP ${response.status}）`);
    }
    return payload as T;
  } finally {
    clearTimeout(timer);
  }
}

/** 二进制下载（财务报表 .csv / .xlsx） */
export async function httpDownload(path: string): Promise<Blob> {
  const token = getToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(resolveApiUrl(path), { headers });
  if (!response.ok) {
    throw new HttpError(response.status, `下载失败（HTTP ${response.status}）`);
  }
  return response.blob();
}
