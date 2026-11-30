export const DRIVER_TYPES = ['USR_MODBUS_MQTT', 'DIRECT_4G_JSON'] as const;
export type DriverType = (typeof DRIVER_TYPES)[number];

export const ENDPOINT_MODES = ['gw', 'dev'] as const;
export type EndpointMode = (typeof ENDPOINT_MODES)[number];

export const CHARGER_OP_STATUSES = [
  'IDLE',
  'OPENING',
  'CHARGING',
  'FAULT',
  'OFFLINE',
  'SPARE',
] as const;
export type ChargerOpStatus = (typeof CHARGER_OP_STATUSES)[number];

export const RELAY_STATES = ['OPEN', 'CLOSED', 'UNKNOWN'] as const;
export type RelayState = (typeof RELAY_STATES)[number];

export const EMPLOYEE_ROLES = ['SUPER_ADMIN', 'ADMIN', 'FINANCE', 'OPERATOR', 'EMPLOYEE', 'VISITOR'] as const;
export type EmployeeRole = (typeof EMPLOYEE_ROLES)[number];

export const EMPLOYEE_STATUSES = ['ACTIVE', 'DISABLED'] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

/** 可访问管理端（小程序管理员分包 / PC Web 后台）的角色 */
export const ADMIN_CONSOLE_ROLES: readonly EmployeeRole[] = ['SUPER_ADMIN', 'ADMIN', 'FINANCE', 'OPERATOR'];

/** 后台细粒度权限码 */
export const ADMIN_PERMISSIONS = [
  'dashboard:view',
  'charger:control',
  'whitelist:manage',
  'whitelist:delete',
  'visitor:manage',
  'tariff:manage',
  'report:view',
  'order:settle',
  'audit:view',
  'rbac:manage',
] as const;
export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

/** 角色默认权限矩阵 */
export const DEFAULT_ROLE_PERMISSIONS: Record<string, readonly AdminPermission[]> = {
  SUPER_ADMIN: [...ADMIN_PERMISSIONS],
  ADMIN: [
    'dashboard:view',
    'charger:control',
    'whitelist:manage',
    'visitor:manage',
    'tariff:manage',
    'report:view',
    'order:settle',
    'audit:view',
  ],
  FINANCE: ['dashboard:view', 'report:view', 'audit:view'],
  OPERATOR: ['dashboard:view', 'charger:control', 'visitor:manage', 'order:settle'],
};

export const ORDER_STATUSES = [
  'CREATED',
  'PAY_CLOSED',
  'PAID_OPENING',
  'OPEN_FAILED_REFUNDING',
  'REFUNDED_ABNORMAL',
  'CHARGING',
  'STOPPING',
  'SETTLE_PENDING_SYNC',
  'SETTLING',
  'COMPLETED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const STOP_REASONS = [
  'USER_CLICK',
  'LOW_POWER_15M',
  'PREPAY_EXHAUSTED',
  'OPEN_TIMEOUT_15S',
  'ADMIN_FORCE',
] as const;
export type StopReason = (typeof STOP_REASONS)[number];

export const SNAPSHOT_SOURCE_TYPES = [
  'START_ANCHOR',
  'MINUTE_TICK',
  'RECONNECT_SYNC',
  'INTERPOLATED',
  'END_ANCHOR',
] as const;
export type SnapshotSourceType = (typeof SNAPSHOT_SOURCE_TYPES)[number];

export const COMMAND_ACTIONS = ['RELAY_CLOSE', 'RELAY_OPEN', 'READ_STATUS'] as const;
export type CommandAction = (typeof COMMAND_ACTIONS)[number];

export const COMMAND_TRIGGER_BYS = [
  'PAYMENT_CALLBACK',
  'USER_STOP',
  'GUARD_LOW_POWER',
  'TIMEOUT_ROLLBACK',
  'ORPHAN_KILL',
  'ADMIN_MANUAL',
] as const;
export type CommandTriggerBy = (typeof COMMAND_TRIGGER_BYS)[number];

export const COMMAND_ACK_STATUSES = ['PENDING', 'SUCCESS', 'TIMEOUT', 'FAILED'] as const;
export type CommandAckStatus = (typeof COMMAND_ACK_STATUSES)[number];

export const AUDIT_ACTION_TYPES = [
  'TARIFF_UPDATE',
  'WHITELIST_CHANGE',
  'MANUAL_REFUND',
  'EMERGENCY_SWITCH',
  'BREAKER_REPLACE',
  'ADMIN_LOGIN',
  'RBAC_UPDATE',
  'VISITOR_CONFIG',
  'VISITOR_PASS',
  'DEPT_CHANGE',
] as const;
export type AuditActionType = (typeof AUDIT_ACTION_TYPES)[number];
