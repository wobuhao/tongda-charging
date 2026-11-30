import {
  ADMIN_CONSOLE_ROLES,
  adminAbnormalOrdersPath,
  adminAccountItemPath,
  adminAccountsPath,
  adminAuditLogsPath,
  adminChargersPath,
  adminDepartmentItemPath,
  adminDepartmentsPath,
  adminEmergencySwitchPath,
  adminMonthlyReportDownloadPath,
  adminMonthlyReportPath,
  adminRolePermissionsPath,
  adminRolesPath,
  adminSettleOrderPath,
  adminTariffPath,
  adminVisitorPassRevokePath,
  adminVisitorPassesPath,
  adminVisitorPolicyPath,
  adminWhitelistImportPath,
  adminWhitelistItemPath,
  adminWhitelistPath,
  adminWhitelistPermanentDeletePath,
  adminWhitelistTemplatePath,
  visitorAuthPath,
  type AdminAccountDto,
  type AdminPermission,
  type AuditLogDto,
  type ChargerSummaryDto,
  type CreateVisitorPassRequest,
  type DepartmentDto,
  type EmployeeRole,
  type EmployeeStatus,
  type RolePermissionDto,
  type TariffSlot,
  type UpdateRolePermissionsRequest,
  type UpdateTariffRequest,
  type UpsertAdminAccountRequest,
  type UpsertDepartmentRequest,
  type UpsertEmployeeRequest,
  type VisitorAuthRequest,
  type VisitorPassDto,
  type VisitorPolicyDto,
} from '@tdcharge/shared';
import { httpDownload, httpRequest, type AdminSession } from './http';

/**
 * 管理端 API SDK（PC Web 后台）。
 *
 * 与小程序管理员分包共用 `@tdcharge/shared` 的路径契约与 DTO 类型，
 * 保证两端对 `/api/v1/admin/*` 的调用口径完全一致。
 */

/** 具备后台访问权限的角色 */
export const ADMIN_ROLES: readonly EmployeeRole[] = ADMIN_CONSOLE_ROLES;

export function canManageAdmin(role: EmployeeRole | null | undefined): boolean {
  return role !== null && role !== undefined && ADMIN_ROLES.includes(role);
}

// ---------------------------------------------------------------------------
// 登录鉴权
// ---------------------------------------------------------------------------

export function adminLogin(
  account: string,
  password: string,
  empName?: string
): Promise<AdminSession> {
  return httpRequest<AdminSession>('/auth/admin/login', {
    method: 'POST',
    auth: false,
    body: {
      username: account,
      empNo: account,
      empName: empName?.trim() || undefined,
      password,
    },
  });
}

export function fetchCurrentProfile(): Promise<{
  operatorId: number;
  empNo: string;
  empName: string;
  role: EmployeeRole;
  permissions: AdminPermission[];
}> {
  return httpRequest('/auth/me');
}

// ---------------------------------------------------------------------------
// 设备监控与应急拉合闸
// ---------------------------------------------------------------------------

export interface AdminChargerDto extends ChargerSummaryDto {
  endpointSn: string;
  modbusSlaveId: number;
  breakerSn: string;
}

export function fetchAdminChargers(): Promise<{ items: AdminChargerDto[]; total: number }> {
  return httpRequest<{ items: AdminChargerDto[]; total: number }>(adminChargersPath());
}

export interface EmergencySwitchPayload {
  chargerId: number;
  action: 'RELAY_CLOSE' | 'RELAY_OPEN';
  reason: string;
}

export interface EmergencySwitchResponse {
  cmdId: string;
  chargerId: number;
  action: 'RELAY_CLOSE' | 'RELAY_OPEN';
  reason: string;
}

export function emergencySwitch(payload: EmergencySwitchPayload): Promise<EmergencySwitchResponse> {
  return httpRequest<EmergencySwitchResponse>(adminEmergencySwitchPath(payload.chargerId), {
    method: 'POST',
    body: { action: payload.action, reason: payload.reason, confirm: true },
  });
}

// ---------------------------------------------------------------------------
// 员工白名单
// ---------------------------------------------------------------------------

export interface EmployeeRecordDto {
  id: number;
  empNo: string;
  empName: string;
  phone: string;
  deptName: string;
  plateNo: string | null;
  wxOpenid: string | null;
  role: EmployeeRole;
  status: EmployeeStatus;
}

export interface WhitelistQuery {
  keyword?: string;
  deptName?: string;
  status?: EmployeeStatus;
}

export function fetchWhitelist(query: WhitelistQuery = {}): Promise<{ items: EmployeeRecordDto[]; total: number }> {
  return httpRequest<{ items: EmployeeRecordDto[]; total: number }>(
    adminWhitelistPath({ keyword: query.keyword, deptName: query.deptName, status: query.status })
  );
}

export function createEmployee(body: UpsertEmployeeRequest): Promise<EmployeeRecordDto> {
  return httpRequest<EmployeeRecordDto>(adminWhitelistPath(), { method: 'POST', body });
}

export function updateEmployee(empNo: string, body: UpsertEmployeeRequest): Promise<EmployeeRecordDto> {
  return httpRequest<EmployeeRecordDto>(adminWhitelistItemPath(empNo), { method: 'PUT', body });
}

export function disableEmployee(empNo: string): Promise<{ empNo: string; status: EmployeeStatus }> {
  return httpRequest<{ empNo: string; status: EmployeeStatus }>(adminWhitelistItemPath(empNo), {
    method: 'DELETE',
  });
}

export function deleteEmployeePermanently(empNo: string): Promise<{ empNo: string; deleted: boolean }> {
  return httpRequest<{ empNo: string; deleted: boolean }>(adminWhitelistPermanentDeletePath(empNo), {
    method: 'DELETE',
  });
}

export interface WhitelistImportResponse {
  format: 'CSV' | 'XLSX';
  total: number;
  accepted: number;
  rejected: { row: number; empNo: string; reason: string }[];
}

export function importWhitelist(fileName: string, content: string): Promise<WhitelistImportResponse> {
  return httpRequest<WhitelistImportResponse>(adminWhitelistImportPath(), {
    method: 'POST',
    body: { fileName, content },
  });
}

export function downloadWhitelistTemplate(format: 'xlsx' | 'csv' = 'xlsx'): Promise<Blob> {
  return httpDownload(adminWhitelistTemplatePath(format));
}

// ---------------------------------------------------------------------------
// 光伏分时电价
// ---------------------------------------------------------------------------

export interface TariffConfigDto {
  versionNo: number;
  defaultPrepayFen: number;
  timeSlots: UpdateTariffRequest['timeSlots'];
  isActive: boolean;
  updatedBy: number;
  effectiveFromMs: number;
}

export function fetchTariff(): Promise<{ active: TariffConfigDto | null; versions: TariffConfigDto[] }> {
  return httpRequest<{ active: TariffConfigDto | null; versions: TariffConfigDto[] }>(adminTariffPath());
}

export function updateTariff(body: UpdateTariffRequest): Promise<{ active: TariffConfigDto }> {
  return httpRequest<{ active: TariffConfigDto }>(adminTariffPath(), { method: 'PUT', body });
}

// ---------------------------------------------------------------------------
// 月结报表
// ---------------------------------------------------------------------------

export interface MonthlyReportRowDto {
  empNo: string;
  empName: string;
  deptName: string;
  chargeCount: number;
  pvKwh: string;
  gridKwh: string;
  prepayTotalFen: number;
  actualTotalFen: number;
  refundTotalFen: number;
  meterCheckedOrders: number;
  meterAbnormalOrders: number;
}

export function fetchMonthlyReport(
  startMonth: string,
  endMonth: string
): Promise<{ items: MonthlyReportRowDto[]; total: number }> {
  return httpRequest<{ items: MonthlyReportRowDto[]; total: number }>(
    adminMonthlyReportPath(startMonth, endMonth)
  );
}

export function downloadMonthlyReport(format: 'csv' | 'xlsx', startMonth: string, endMonth: string): Promise<Blob> {
  return httpDownload(adminMonthlyReportDownloadPath(format, startMonth, endMonth));
}

// ---------------------------------------------------------------------------
// 异常单核销
// ---------------------------------------------------------------------------

export interface AbnormalOrderDto {
  orderNo: string;
  chargerCode: string;
  chargerName: string;
  empNo: string;
  empName: string;
  startKwh: string | null;
  lastReportedKwh: string | null;
  prepayAmountFen: number;
  startedAt: string | null;
  suspendedAt: string | null;
  reason: string;
}

export function fetchAbnormalOrders(): Promise<{ items: AbnormalOrderDto[]; total: number }> {
  return httpRequest<{ items: AbnormalOrderDto[]; total: number }>(adminAbnormalOrdersPath());
}

export function settleAbnormalOrder(
  orderNo: string,
  endKwh: string,
  remark: string
): Promise<{ orderNo: string; status: string; refundAmountFen: number }> {
  return httpRequest<{ orderNo: string; status: string; refundAmountFen: number }>(
    adminSettleOrderPath(orderNo),
    { method: 'POST', body: { endKwh, remark } }
  );
}

// ---------------------------------------------------------------------------
// 操作日志
// ---------------------------------------------------------------------------

export function fetchAuditLogs(query?: {
  actionType?: string;
  keyword?: string;
  limit?: number;
}): Promise<{ items: AuditLogDto[]; total: number }> {
  return httpRequest<{ items: AuditLogDto[]; total: number }>(adminAuditLogsPath(query));
}

// ---------------------------------------------------------------------------
// 角色权限配置与后台账号管理
// ---------------------------------------------------------------------------

export function fetchRoles(): Promise<{ items: RolePermissionDto[]; total: number }> {
  return httpRequest<{ items: RolePermissionDto[]; total: number }>(adminRolesPath());
}

export function updateRolePermissions(
  roleCode: string,
  payload: UpdateRolePermissionsRequest
): Promise<RolePermissionDto> {
  return httpRequest<RolePermissionDto>(adminRolePermissionsPath(roleCode), {
    method: 'PUT',
    body: payload,
  });
}

export function fetchAdminAccounts(): Promise<{ items: AdminAccountDto[]; total: number }> {
  return httpRequest<{ items: AdminAccountDto[]; total: number }>(adminAccountsPath());
}

export function createAdminAccount(payload: UpsertAdminAccountRequest): Promise<AdminAccountDto> {
  return httpRequest<AdminAccountDto>(adminAccountsPath(), {
    method: 'POST',
    body: payload,
  });
}

export function updateAdminAccount(
  username: string,
  payload: UpsertAdminAccountRequest
): Promise<AdminAccountDto> {
  return httpRequest<AdminAccountDto>(adminAccountItemPath(username), {
    method: 'PUT',
    body: payload,
  });
}

// ---------------------------------------------------------------------------
// 外来访客充电配置、临时通行证与扫码鉴权测试
// ---------------------------------------------------------------------------

export interface VisitorPolicyResponse {
  policy: VisitorPolicyDto;
  previewSlots: TariffSlot[];
}

export function fetchVisitorPolicy(): Promise<VisitorPolicyResponse> {
  return httpRequest<VisitorPolicyResponse>(adminVisitorPolicyPath());
}

export function updateVisitorPolicy(payload: VisitorPolicyDto): Promise<VisitorPolicyResponse> {
  return httpRequest<VisitorPolicyResponse>(adminVisitorPolicyPath(), {
    method: 'PUT',
    body: payload,
  });
}

export function fetchVisitorPasses(query?: {
  status?: string;
  keyword?: string;
}): Promise<{ items: VisitorPassDto[]; total: number }> {
  return httpRequest<{ items: VisitorPassDto[]; total: number }>(adminVisitorPassesPath(query));
}

export function createVisitorPass(payload: CreateVisitorPassRequest): Promise<VisitorPassDto> {
  return httpRequest<VisitorPassDto>(adminVisitorPassesPath(), {
    method: 'POST',
    body: payload,
  });
}

export function revokeVisitorPass(passCode: string): Promise<VisitorPassDto> {
  return httpRequest<VisitorPassDto>(adminVisitorPassRevokePath(passCode), {
    method: 'POST',
  });
}

export function testVisitorAuth(payload: VisitorAuthRequest): Promise<{
  token: string;
  profile: {
    empNo: string;
    empName: string;
    phone: string;
    companyName: string;
    plateNo: string | null;
    role: 'VISITOR';
  };
  policy: {
    prepayAmountFen: number;
    maxDailyHours: number;
    allowedChargerCodes: string[];
    timeSlots: TariffSlot[];
  };
}> {
  return httpRequest(visitorAuthPath(), {
    method: 'POST',
    auth: false,
    body: payload,
  });
}

// ---------------------------------------------------------------------------
// 部门管理
// ---------------------------------------------------------------------------

export function fetchDepartments(query?: {
  keyword?: string;
  status?: string;
}): Promise<{ items: DepartmentDto[]; total: number }> {
  return httpRequest<{ items: DepartmentDto[]; total: number }>(adminDepartmentsPath(query));
}

export function createDepartment(payload: UpsertDepartmentRequest): Promise<DepartmentDto> {
  return httpRequest<DepartmentDto>(adminDepartmentsPath(), {
    method: 'POST',
    body: payload,
  });
}

export function updateDepartment(id: number, payload: UpsertDepartmentRequest): Promise<DepartmentDto> {
  return httpRequest<DepartmentDto>(adminDepartmentItemPath(id), {
    method: 'PUT',
    body: payload,
  });
}

export function deleteDepartment(id: number): Promise<{ id: number; deleted: boolean }> {
  return httpRequest<{ id: number; deleted: boolean }>(adminDepartmentItemPath(id), {
    method: 'DELETE',
  });
}
