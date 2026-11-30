/**
 * 管理端 REST 路径契约。
 *
 * 小程序管理员分包（apps/miniprogram/src/subpackages/admin）与
 * 方案 B PC Web 后台（apps/admin-web）共用同一份路径定义，
 * 保证两端对 `/api/v1/admin/*` 的调用口径完全一致。
 */

export const API_V1_PREFIX = '/api/v1';

export function adminChargersPath(): string {
  return `${API_V1_PREFIX}/admin/chargers`;
}

export function adminEmergencySwitchPath(chargerId: number): string {
  return `${API_V1_PREFIX}/admin/chargers/${chargerId}/emergency-switch`;
}

export function adminWhitelistPath(query?: { keyword?: string; deptName?: string; status?: string }): string {
  const parts: string[] = [];
  if (query?.keyword) parts.push(`keyword=${encodeURIComponent(query.keyword)}`);
  if (query?.deptName) parts.push(`deptName=${encodeURIComponent(query.deptName)}`);
  if (query?.status) parts.push(`status=${query.status}`);
  const base = `${API_V1_PREFIX}/admin/whitelist`;
  return parts.length > 0 ? `${base}?${parts.join('&')}` : base;
}

export function adminWhitelistItemPath(empNo: string): string {
  return `${API_V1_PREFIX}/admin/whitelist/${encodeURIComponent(empNo)}`;
}

export function adminWhitelistPermanentDeletePath(empNo: string): string {
  return `${API_V1_PREFIX}/admin/whitelist/${encodeURIComponent(empNo)}/permanent`;
}

export function adminWhitelistImportPath(): string {
  return `${API_V1_PREFIX}/admin/whitelist/import`;
}

export function adminWhitelistTemplatePath(format: 'xlsx' | 'csv' = 'xlsx'): string {
  return `${API_V1_PREFIX}/admin/whitelist/template.${format}`;
}

export function adminTariffPath(): string {
  return `${API_V1_PREFIX}/admin/tariff`;
}

export function adminMonthlyReportPath(startMonth: string, endMonth: string): string {
  return `${API_V1_PREFIX}/admin/report/monthly?startMonth=${startMonth}&endMonth=${endMonth}`;
}

/** 财务报表下载直链（.csv / .xlsx） */
export function adminMonthlyReportDownloadPath(
  format: 'csv' | 'xlsx',
  startMonth: string,
  endMonth: string
): string {
  return `${API_V1_PREFIX}/admin/report/monthly.${format}?startMonth=${startMonth}&endMonth=${endMonth}`;
}

export function adminAbnormalOrdersPath(): string {
  return `${API_V1_PREFIX}/admin/orders/abnormal`;
}

export function adminSettleOrderPath(orderNo: string): string {
  return `${API_V1_PREFIX}/admin/orders/${encodeURIComponent(orderNo)}/settle`;
}

export function adminAuditLogsPath(query?: { actionType?: string; keyword?: string; limit?: number }): string {
  const parts: string[] = [];
  if (query?.actionType) parts.push(`actionType=${encodeURIComponent(query.actionType)}`);
  if (query?.keyword) parts.push(`keyword=${encodeURIComponent(query.keyword)}`);
  if (query?.limit) parts.push(`limit=${query.limit}`);
  const base = `${API_V1_PREFIX}/admin/audit-logs`;
  return parts.length > 0 ? `${base}?${parts.join('&')}` : base;
}

export function adminRolesPath(): string {
  return `${API_V1_PREFIX}/admin/rbac/roles`;
}

export function adminRolePermissionsPath(roleCode: string): string {
  return `${API_V1_PREFIX}/admin/rbac/roles/${encodeURIComponent(roleCode)}`;
}

export function adminAccountsPath(): string {
  return `${API_V1_PREFIX}/admin/rbac/accounts`;
}

export function adminAccountItemPath(username: string): string {
  return `${API_V1_PREFIX}/admin/rbac/accounts/${encodeURIComponent(username)}`;
}

export function adminVisitorPolicyPath(): string {
  return `${API_V1_PREFIX}/admin/visitors/policy`;
}

export function adminVisitorPassesPath(query?: { status?: string; keyword?: string }): string {
  const parts: string[] = [];
  if (query?.status) parts.push(`status=${encodeURIComponent(query.status)}`);
  if (query?.keyword) parts.push(`keyword=${encodeURIComponent(query.keyword)}`);
  const base = `${API_V1_PREFIX}/admin/visitors/passes`;
  return parts.length > 0 ? `${base}?${parts.join('&')}` : base;
}

export function adminVisitorPassRevokePath(passCode: string): string {
  return `${API_V1_PREFIX}/admin/visitors/passes/${encodeURIComponent(passCode)}/revoke`;
}

export function visitorAuthPath(): string {
  return `${API_V1_PREFIX}/visitor/auth`;
}

export function adminDepartmentsPath(query?: { keyword?: string; status?: string }): string {
  const parts: string[] = [];
  if (query?.keyword) parts.push(`keyword=${encodeURIComponent(query.keyword)}`);
  if (query?.status) parts.push(`status=${encodeURIComponent(query.status)}`);
  const base = `${API_V1_PREFIX}/admin/departments`;
  return parts.length > 0 ? `${base}?${parts.join('&')}` : base;
}

export function adminDepartmentItemPath(id: number): string {
  return `${API_V1_PREFIX}/admin/departments/${id}`;
}
