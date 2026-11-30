import type {
  AdminAccountDto,
  AdminPermission,
  AuditLogDto,
  CreateVisitorPassRequest,
  EmployeeRole,
  RolePermissionDto,
  UpdateRolePermissionsRequest,
  UpsertAdminAccountRequest,
  VisitorPassDto,
  VisitorPolicyDto,
} from '@tdcharge/shared';

export interface AdminAccountWithHash extends AdminAccountDto {
  passwordHash: string;
}

export interface AuditLogFilter {
  actionType?: string;
  keyword?: string;
  limit?: number;
}

export interface VisitorPassFilter {
  status?: string;
  keyword?: string;
}

export interface PlatformRepository {
  listRoles(): Promise<RolePermissionDto[]>;
  getRolePermissions(roleCode: EmployeeRole): Promise<AdminPermission[]>;
  updateRolePermissions(roleCode: string, input: UpdateRolePermissionsRequest): Promise<RolePermissionDto>;

  listAdminAccounts(): Promise<AdminAccountDto[]>;
  findAdminAccountByUsername(username: string): Promise<AdminAccountWithHash | null>;
  upsertAdminAccount(input: UpsertAdminAccountRequest, passwordHash?: string): Promise<AdminAccountDto>;
  touchAdminAccountLogin(username: string, nowMs: number): Promise<void>;

  listAuditLogs(filter?: AuditLogFilter): Promise<AuditLogDto[]>;

  getVisitorPolicy(): Promise<VisitorPolicyDto>;
  updateVisitorPolicy(policy: VisitorPolicyDto): Promise<VisitorPolicyDto>;

  listVisitorPasses(filter?: VisitorPassFilter): Promise<VisitorPassDto[]>;
  findVisitorPassByCode(passCode: string): Promise<VisitorPassDto | null>;
  createVisitorPass(input: CreateVisitorPassRequest, issuedBy: string): Promise<VisitorPassDto>;
  revokeVisitorPass(passCode: string): Promise<VisitorPassDto>;
}

export const DEFAULT_VISITOR_POLICY: VisitorPolicyDto = {
  enabled: true,
  requirePassCode: false,
  pricingMode: 'SURCHARGE',
  surchargeFen: 40,
  flatPriceFen: 120,
  prepayAmountFen: 5000,
  maxDailyHours: 6,
  allowedChargerCodes: ['TD-AC01', 'TD-AC02', 'TD-AC03'],
};

export const DEFAULT_ROLE_META: Array<{
  roleCode: 'SUPER_ADMIN' | 'ADMIN' | 'FINANCE' | 'OPERATOR';
  roleName: string;
  description: string;
}> = [
  {
    roleCode: 'SUPER_ADMIN',
    roleName: '超级管理员',
    description: '系统最高权限，拥有全模块与角色权限/后台账号配置能力',
  },
  {
    roleCode: 'ADMIN',
    roleName: '园区管理员',
    description: '负责设备监控、白名单、访客放行、电价配置与异常单核销',
  },
  {
    roleCode: 'FINANCE',
    roleName: '财务专员',
    description: '负责月结财务对账报表查看、Excel/CSV 导出与审计溯源',
  },
  {
    roleCode: 'OPERATOR',
    roleName: '现场运维',
    description: '负责设备状态巡检、应急拉合闸、访客临时放行与异常单处理',
  },
];
