import {
  ADMIN_CONSOLE_ROLES,
  adminAbnormalOrdersPath,
  adminChargersPath,
  adminEmergencySwitchPath,
  adminMonthlyReportDownloadPath,
  adminMonthlyReportPath,
  adminSettleOrderPath,
  adminTariffPath,
  adminWhitelistImportPath,
  adminWhitelistItemPath,
  adminWhitelistPath,
  type ChargerSummaryDto,
  type EmployeeRole,
  type EmployeeStatus,
  type UpdateTariffRequest,
  type UpsertEmployeeRequest,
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

/**
 * 后台登录。方案 B 预留接口：服务端 `/auth/admin/login` 尚未实现，
 * 骨架阶段先按此契约接入，待后端补齐后即可直接联通。
 */
export function adminLogin(empNo: string, empName: string, password: string): Promise<AdminSession> {
  return httpRequest<AdminSession>('/auth/admin/login', {
    method: 'POST',
    auth: false,
    body: { empNo, empName, password },
  });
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
