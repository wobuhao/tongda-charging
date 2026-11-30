import type {
  AdminAccountDto,
  AdminPermission,
  AuditLogDto,
  CreateVisitorPassRequest,
  DepartmentDto,
  EmployeeRole,
  RolePermissionDto,
  UpdateRolePermissionsRequest,
  UpsertAdminAccountRequest,
  UpsertDepartmentRequest,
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

export interface DepartmentFilter {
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

  listDepartments(filter?: DepartmentFilter): Promise<DepartmentDto[]>;
  createDepartment(input: UpsertDepartmentRequest): Promise<DepartmentDto>;
  updateDepartment(id: number, input: UpsertDepartmentRequest): Promise<DepartmentDto>;
  deleteDepartment(id: number): Promise<void>;
}

export const DEFAULT_DEPARTMENTS: Array<{
  deptCode: string;
  deptName: string;
  leaderName: string;
  phone: string | null;
  sortOrder: number;
  remark: string;
}> = [
  { deptCode: 'DEPT_ADMIN', deptName: '行政部', leaderName: '李主管', phone: '13800000999', sortOrder: 10, remark: '园区行政与后勤保障' },
  { deptCode: 'DEPT_FIN', deptName: '财务部', leaderName: '王财务', phone: '13800000888', sortOrder: 20, remark: '充电月结对账与核算' },
  { deptCode: 'DEPT_PROD', deptName: '生产部', leaderName: '张工', phone: '13800000001', sortOrder: 30, remark: '一线生产车间' },
  { deptCode: 'DEPT_RD', deptName: '研发部', leaderName: '陈工', phone: '13800000002', sortOrder: 40, remark: '技术与产品研发' },
  { deptCode: 'DEPT_LOG', deptName: '物流部', leaderName: '刘工', phone: '13800000003', sortOrder: 50, remark: '仓储与车队物流' },
  { deptCode: 'DEPT_UNASSIGNED', deptName: '未分配部门', leaderName: '', phone: null, sortOrder: 99, remark: '批量导入未填写部门时的默认归属' },
];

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
