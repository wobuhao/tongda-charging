import { z } from 'zod';
import {
  ADMIN_PERMISSIONS,
  AUDIT_ACTION_TYPES,
  CHARGER_OP_STATUSES,
  DRIVER_TYPES,
  EMPLOYEE_ROLES,
  EMPLOYEE_STATUSES,
  ORDER_STATUSES,
  RELAY_STATES,
  STOP_REASONS,
} from './enums.js';

const hhmmRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

export const TariffSlotSchema = z.object({
  code: z.string().min(1).max(16),
  label: z.string().min(1).max(32),
  start: z.string().regex(hhmmRegex, '时间格式必须为 HH:mm'),
  end: z.string().regex(hhmmRegex, '时间格式必须为 HH:mm'),
  priceFen: z.number().int().min(0).max(10000),
});
export type TariffSlot = z.infer<typeof TariffSlotSchema>;

export const UpdateTariffRequestSchema = z.object({
  defaultPrepayFen: z.number().int().min(100).max(50000),
  timeSlots: z.array(TariffSlotSchema).min(1).max(12),
});
export type UpdateTariffRequest = z.infer<typeof UpdateTariffRequestSchema>;

/** 校验分时时段数组是否无缝且无重叠地覆盖全天 1440 分钟（支持跨午夜时段如 16:00 -> 10:00） */
export function validateTariffSlotsCoverage(slots: TariffSlot[]): { ok: boolean; error?: string } {
  const covered = new Uint8Array(1440);
  for (const slot of slots) {
    const startMin = parseHhmmToMinutes(slot.start);
    const endMin = parseHhmmToMinutes(slot.end);
    if (startMin === endMin) {
      if (slots.length === 1) {
        covered.fill(1);
        continue;
      }
      return { ok: false, error: `时段 ${slot.code} 起止时间相同` };
    }
    const ranges: [number, number][] =
      startMin < endMin
        ? [[startMin, endMin]]
        : [
            [startMin, 1440],
            [0, endMin],
          ];
    for (const [a, b] of ranges) {
      for (let m = a; m < b; m++) {
        if (covered[m] === 1) {
          return { ok: false, error: `时段 ${slot.code} 存在重叠分钟（第 ${m} 分钟）` };
        }
        covered[m] = 1;
      }
    }
  }
  for (let m = 0; m < 1440; m++) {
    if (covered[m] === 0) {
      return { ok: false, error: `全天存在未覆盖电价空洞（第 ${m} 分钟）` };
    }
  }
  return { ok: true };
}

export function parseHhmmToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  return Number(hStr) * 60 + Number(mStr);
}

export const EmployeeBindRequestSchema = z.object({
  wxCode: z.string().min(1),
  empNo: z.string().trim().min(1).max(32),
  empName: z.string().trim().min(1).max(32),
});
export type EmployeeBindRequest = z.infer<typeof EmployeeBindRequestSchema>;

export const CreateOrderRequestSchema = z.object({
  chargerCode: z.string().trim().min(1).max(32),
  prepayAmountFen: z.number().int().min(100).max(50000).optional(),
});
export type CreateOrderRequest = z.infer<typeof CreateOrderRequestSchema>;

export const EmergencySwitchRequestSchema = z.object({
  action: z.enum(['RELAY_CLOSE', 'RELAY_OPEN']),
  reason: z.string().trim().min(2).max(120),
});
export type EmergencySwitchRequest = z.infer<typeof EmergencySwitchRequestSchema>;

export const UpsertEmployeeRequestSchema = z.object({
  empNo: z.string().trim().min(1).max(32),
  empName: z.string().trim().min(1).max(32),
  phone: z.string().trim().min(6).max(20),
  deptName: z.string().trim().max(64).default(''),
  plateNo: z.string().trim().max(16).nullable().optional(),
  role: z.enum(EMPLOYEE_ROLES).default('EMPLOYEE'),
  status: z.enum(EMPLOYEE_STATUSES).default('ACTIVE'),
});
export type UpsertEmployeeRequest = z.infer<typeof UpsertEmployeeRequestSchema>;

export interface BillingSliceItem {
  code: string;
  label: string;
  kwh: string;
  priceFen: number;
  feeFen: number;
}

export interface ChargerSummaryDto {
  id: number;
  chargerCode: string;
  chargerName: string;
  driverType: (typeof DRIVER_TYPES)[number];
  opStatus: (typeof CHARGER_OP_STATUSES)[number];
  relayState: (typeof RELAY_STATES)[number];
  lastTotalKwh: string;
  lastPowerW: number;
  lastVoltageV: number;
  lastCurrentA: number;
  currentOrderNo: string | null;
  lastSeenAt: string | null;
  isOnline: boolean;
}

export interface OrderDetailDto {
  orderNo: string;
  chargerCode: string;
  chargerName: string;
  status: (typeof ORDER_STATUSES)[number];
  prepayAmountFen: number;
  startKwh: string | null;
  endKwh: string | null;
  totalKwh: string;
  pvKwh: string;
  gridKwh: string;
  actualAmountFen: number;
  refundAmountFen: number;
  slices: BillingSliceItem[];
  stopReason: (typeof STOP_REASONS)[number] | null;
  chargingStartedAt: string | null;
  endedAt: string | null;
  settledAt: string | null;
}

// ---------------------------------------------------------------------------
// 角色权限配置（RBAC）、后台账号、操作日志与外来访客充电契约
// ---------------------------------------------------------------------------

export const UpdateRolePermissionsRequestSchema = z.object({
  roleName: z.string().trim().min(1).max(32).optional(),
  description: z.string().trim().max(120).optional(),
  permissions: z.array(z.enum(ADMIN_PERMISSIONS)),
});
export type UpdateRolePermissionsRequest = z.infer<typeof UpdateRolePermissionsRequestSchema>;

export const UpsertAdminAccountRequestSchema = z.object({
  username: z.string().trim().min(2).max(32).regex(/^[a-zA-Z0-9_.-]+$/, '账号仅支持字母、数字、点与下划线'),
  displayName: z.string().trim().min(1).max(32),
  role: z.enum(['SUPER_ADMIN', 'ADMIN', 'FINANCE', 'OPERATOR']),
  status: z.enum(EMPLOYEE_STATUSES).default('ACTIVE'),
  password: z.string().min(6).max(64).optional(),
});
export type UpsertAdminAccountRequest = z.infer<typeof UpsertAdminAccountRequestSchema>;

export interface RolePermissionDto {
  roleCode: string;
  roleName: string;
  description: string;
  isSystem: boolean;
  permissions: (typeof ADMIN_PERMISSIONS)[number][];
  updatedAt: string;
}

export interface AdminAccountDto {
  id: number;
  username: string;
  displayName: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'FINANCE' | 'OPERATOR';
  status: (typeof EMPLOYEE_STATUSES)[number];
  isBuiltin: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AuditLogDto {
  id: number;
  operatorId: number;
  operatorName: string;
  operatorAccount: string;
  actionType: (typeof AUDIT_ACTION_TYPES)[number];
  targetId: string;
  beforeJson: unknown;
  afterJson: unknown;
  clientIp: string | null;
  createdAt: string;
}

export const VisitorPolicySchema = z.object({
  enabled: z.boolean(),
  requirePassCode: z.boolean(),
  pricingMode: z.enum(['SURCHARGE', 'FLAT']),
  surchargeFen: z.number().int().min(0).max(500),
  flatPriceFen: z.number().int().min(10).max(1000),
  prepayAmountFen: z.number().int().min(100).max(50000),
  maxDailyHours: z.number().int().min(1).max(24),
  allowedChargerCodes: z.array(z.string().trim().min(1).max(32)),
});
export type VisitorPolicyDto = z.infer<typeof VisitorPolicySchema>;

export const CreateVisitorPassRequestSchema = z.object({
  visitorName: z.string().trim().min(1).max(32),
  phone: z.string().trim().min(6).max(20),
  companyName: z.string().trim().max(64).default(''),
  plateNo: z.string().trim().max(16).nullable().optional(),
  allowedChargerCode: z.string().trim().max(32).nullable().optional(),
  validHours: z.number().int().min(1).max(168).default(24),
  remark: z.string().trim().max(120).default(''),
});
export type CreateVisitorPassRequest = z.infer<typeof CreateVisitorPassRequestSchema>;

export interface VisitorPassDto {
  id: number;
  passCode: string;
  visitorName: string;
  phone: string;
  companyName: string;
  plateNo: string | null;
  allowedChargerCode: string | null;
  status: 'ACTIVE' | 'USED' | 'EXPIRED' | 'REVOKED';
  expiresAt: string;
  issuedBy: string;
  remark: string;
  createdAt: string;
}

export const VisitorAuthRequestSchema = z.object({
  visitorName: z.string().trim().min(1).max(32),
  phone: z.string().trim().min(6).max(20),
  plateNo: z.string().trim().max(16).optional(),
  passCode: z.string().trim().max(16).optional(),
});
export type VisitorAuthRequest = z.infer<typeof VisitorAuthRequestSchema>;

// ---------------------------------------------------------------------------
// 部门管理契约
// ---------------------------------------------------------------------------

export const UpsertDepartmentRequestSchema = z.object({
  deptCode: z
    .string()
    .trim()
    .min(2, '部门编码至少 2 个字符')
    .max(32)
    .regex(/^[a-zA-Z0-9_-]+$/, '部门编码仅支持字母、数字、下划线与短横线'),
  deptName: z.string().trim().min(1, '部门名称不能为空').max(64),
  leaderName: z.string().trim().max(32).default(''),
  phone: z.string().trim().max(20).nullable().optional(),
  sortOrder: z.number().int().min(0).max(9999).default(10),
  status: z.enum(EMPLOYEE_STATUSES).default('ACTIVE'),
  remark: z.string().trim().max(120).default(''),
});
export type UpsertDepartmentRequest = z.infer<typeof UpsertDepartmentRequestSchema>;

export interface DepartmentDto {
  id: number;
  deptCode: string;
  deptName: string;
  leaderName: string;
  phone: string | null;
  sortOrder: number;
  status: (typeof EMPLOYEE_STATUSES)[number];
  remark: string;
  employeeCount: number;
  createdAt: string;
  updatedAt: string;
}
