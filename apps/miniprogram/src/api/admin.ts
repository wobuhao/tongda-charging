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
import { apiUrl, request } from './client';

/** 管理端可用角色（设备应急拉合闸、白名单、电价、报表） */
export const ADMIN_ROLES: readonly EmployeeRole[] = ADMIN_CONSOLE_ROLES;

/** 是否具备管理端访问权限 */
export function canManageAdmin(role: EmployeeRole | null | undefined): boolean {
  return role !== null && role !== undefined && ADMIN_ROLES.includes(role);
}

/** 设备监控行（对应服务端 AdminChargerMonitorDto） */
export interface AdminChargerDto extends ChargerSummaryDto {
  endpointSn: string;
  modbusSlaveId: number;
  breakerSn: string;
}

export function fetchAdminChargers(): Promise<{ items: AdminChargerDto[]; total: number }> {
  return request<{ items: AdminChargerDto[]; total: number }>(adminChargersPath());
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

/** 应急拉合闸：必须携带二次确认标记（confirm=true） */
export function emergencySwitch(payload: EmergencySwitchPayload): Promise<EmergencySwitchResponse> {
  return request<EmergencySwitchResponse>(adminEmergencySwitchPath(payload.chargerId), {
    method: 'POST',
    data: { action: payload.action, reason: payload.reason, confirm: true },
  });
}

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
  const path = adminWhitelistPath({ keyword: query.keyword, deptName: query.deptName, status: query.status });
  return request<{ items: EmployeeRecordDto[]; total: number }>(path);
}

export function createEmployee(body: UpsertEmployeeRequest): Promise<EmployeeRecordDto> {
  return request<EmployeeRecordDto>(adminWhitelistPath(), { method: 'POST', data: body });
}

export function updateEmployee(empNo: string, body: UpsertEmployeeRequest): Promise<EmployeeRecordDto> {
  return request<EmployeeRecordDto>(adminWhitelistItemPath(empNo), { method: 'PUT', data: body });
}

export function disableEmployee(empNo: string): Promise<{ empNo: string; status: EmployeeStatus }> {
  return request<{ empNo: string; status: EmployeeStatus }>(adminWhitelistItemPath(empNo), {
    method: 'DELETE',
  });
}

export interface WhitelistImportResponse {
  format: 'CSV' | 'XLSX';
  total: number;
  accepted: number;
  rejected: { row: number; empNo: string; reason: string }[];
}

/** 白名单批量导入：.csv 传原文，.xlsx 传 base64 */
export function importWhitelist(fileName: string, content: string): Promise<WhitelistImportResponse> {
  return request<WhitelistImportResponse>(adminWhitelistImportPath(), {
    method: 'POST',
    data: { fileName, content },
  });
}

export interface TariffConfigDto {
  versionNo: number;
  defaultPrepayFen: number;
  timeSlots: UpdateTariffRequest['timeSlots'];
  isActive: boolean;
  updatedBy: number;
  effectiveFromMs: number;
}

export function fetchTariff(): Promise<{ active: TariffConfigDto | null; versions: TariffConfigDto[] }> {
  return request<{ active: TariffConfigDto | null; versions: TariffConfigDto[] }>(adminTariffPath());
}

export function updateTariff(body: UpdateTariffRequest): Promise<{ active: TariffConfigDto }> {
  return request<{ active: TariffConfigDto }>(adminTariffPath(), { method: 'PUT', data: body });
}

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
  return request<{ items: MonthlyReportRowDto[]; total: number }>(
    adminMonthlyReportPath(startMonth, endMonth)
  );
}

/** 财务报表下载直链（.csv / .xlsx） */
export function reportDownloadUrl(format: 'csv' | 'xlsx', startMonth: string, endMonth: string): string {
  return apiUrl(adminMonthlyReportDownloadPath(format, startMonth, endMonth));
}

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
  return request<{ items: AbnormalOrderDto[]; total: number }>(adminAbnormalOrdersPath());
}

/** 核销异常挂起单：补录真实结束表底后由后端闭环结算 */
export function settleAbnormalOrder(
  orderNo: string,
  endKwh: string,
  remark: string
): Promise<{ orderNo: string; status: string; refundAmountFen: number }> {
  return request<{ orderNo: string; status: string; refundAmountFen: number }>(
    adminSettleOrderPath(orderNo),
    { method: 'POST', data: { endKwh, remark } }
  );
}
