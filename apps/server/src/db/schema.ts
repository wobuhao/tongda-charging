import {
  bigint,
  boolean,
  date,
  datetime,
  decimal,
  index,
  int,
  json,
  mysqlTable,
  smallint,
  text,
  tinyint,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/mysql-core';
import type { AdminPermission, BillingSliceItem, TariffSlot } from '@tdcharge/shared';

export const chargers = mysqlTable(
  'chargers',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    chargerCode: varchar('charger_code', { length: 32 }).notNull(),
    chargerName: varchar('charger_name', { length: 64 }).notNull(),
    qrToken: varchar('qr_token', { length: 64 }).notNull(),
    driverType: varchar('driver_type', { length: 24 }).notNull(),
    endpointSn: varchar('endpoint_sn', { length: 64 }).notNull(),
    modbusSlaveId: tinyint('modbus_slave_id', { unsigned: true }).notNull().default(1),
    breakerSn: varchar('breaker_sn', { length: 64 }).notNull(),
    opStatus: varchar('op_status', { length: 16 }).notNull().default('IDLE'),
    relayState: varchar('relay_state', { length: 12 }).notNull().default('OPEN'),
    lastTotalKwh: decimal('last_total_kwh', { precision: 12, scale: 3 }).notNull().default('0.000'),
    lastPowerW: decimal('last_power_w', { precision: 10, scale: 1 }).notNull().default('0.0'),
    lastVoltageV: decimal('last_voltage_v', { precision: 6, scale: 1 }).notNull().default('0.0'),
    lastCurrentA: decimal('last_current_a', { precision: 6, scale: 2 }).notNull().default('0.00'),
    currentOrderNo: varchar('current_order_no', { length: 40 }),
    lastSeenAt: datetime('last_seen_at', { fsp: 3 }),
    createdAt: datetime('created_at', { fsp: 3 }).notNull(),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull(),
  },
  (t) => [
    uniqueIndex('uk_charger_code').on(t.chargerCode),
    uniqueIndex('uk_qr_token').on(t.qrToken),
    uniqueIndex('uk_breaker_sn').on(t.breakerSn),
    uniqueIndex('uk_endpoint_slave').on(t.endpointSn, t.modbusSlaveId),
    index('idx_op_status_seen').on(t.opStatus, t.lastSeenAt),
  ]
);

export const mqttEndpoints = mysqlTable(
  'mqtt_endpoints',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    endpointSn: varchar('endpoint_sn', { length: 64 }).notNull(),
    endpointMode: varchar('endpoint_mode', { length: 8 }).notNull(),
    passwordHash: varchar('password_hash', { length: 128 }).notNull(),
    salt: varchar('salt', { length: 32 }).notNull(),
    simIccid: varchar('sim_iccid', { length: 32 }),
    signalRsrpDbm: smallint('signal_rsrp_dbm'),
    isEnabled: boolean('is_enabled').notNull().default(true),
    lastConnectedAt: datetime('last_connected_at', { fsp: 3 }),
  },
  (t) => [uniqueIndex('uk_endpoint_sn').on(t.endpointSn)]
);

export const employees = mysqlTable(
  'employees',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    empNo: varchar('emp_no', { length: 32 }).notNull(),
    empName: varchar('emp_name', { length: 32 }).notNull(),
    phone: varchar('phone', { length: 20 }).notNull(),
    deptName: varchar('dept_name', { length: 64 }).notNull().default(''),
    plateNo: varchar('plate_no', { length: 16 }),
    wxOpenid: varchar('wx_openid', { length: 64 }),
    role: varchar('role', { length: 16 }).notNull().default('EMPLOYEE'),
    status: varchar('status', { length: 16 }).notNull().default('ACTIVE'),
    boundAt: datetime('bound_at', { fsp: 3 }),
    createdAt: datetime('created_at', { fsp: 3 }).notNull(),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull(),
  },
  (t) => [
    uniqueIndex('uk_emp_no').on(t.empNo),
    uniqueIndex('uk_phone').on(t.phone),
    uniqueIndex('uk_wx_openid').on(t.wxOpenid),
    index('idx_dept_status').on(t.deptName, t.status),
  ]
);

export const tariffConfigs = mysqlTable(
  'tariff_configs',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    versionNo: int('version_no', { unsigned: true }).notNull(),
    defaultPrepayFen: int('default_prepay_fen', { unsigned: true }).notNull().default(3000),
    timeSlotsJson: json('time_slots_json').$type<TariffSlot[]>().notNull(),
    isActive: boolean('is_active').notNull().default(true),
    updatedBy: bigint('updated_by', { mode: 'number', unsigned: true }).notNull(),
    effectiveFrom: datetime('effective_from', { fsp: 3 }).notNull(),
  },
  (t) => [uniqueIndex('uk_version_no').on(t.versionNo)]
);

export const chargingOrders = mysqlTable(
  'charging_orders',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    orderNo: varchar('order_no', { length: 40 }).notNull(),
    employeeId: bigint('employee_id', { mode: 'number', unsigned: true }).notNull(),
    chargerId: bigint('charger_id', { mode: 'number', unsigned: true }).notNull(),
    tariffVersionNo: int('tariff_version_no', { unsigned: true }).notNull(),
    tariffSnapshotJson: json('tariff_snapshot_json').$type<TariffSlot[]>().notNull(),
    status: varchar('status', { length: 28 }).notNull(),
    wxOutTradeNo: varchar('wx_out_trade_no', { length: 40 }).notNull(),
    wxTransactionId: varchar('wx_transaction_id', { length: 64 }),
    wxOutRefundNo: varchar('wx_out_refund_no', { length: 44 }),
    wxRefundId: varchar('wx_refund_id', { length: 64 }),
    prepayAmountFen: int('prepay_amount_fen', { unsigned: true }).notNull(),
    startKwh: decimal('start_kwh', { precision: 12, scale: 3 }),
    endKwh: decimal('end_kwh', { precision: 12, scale: 3 }),
    totalKwh: decimal('total_kwh', { precision: 12, scale: 3 }).notNull().default('0.000'),
    pvKwh: decimal('pv_kwh', { precision: 12, scale: 3 }).notNull().default('0.000'),
    gridKwh: decimal('grid_kwh', { precision: 12, scale: 3 }).notNull().default('0.000'),
    actualAmountFen: int('actual_amount_fen', { unsigned: true }).notNull().default(0),
    refundAmountFen: int('refund_amount_fen', { unsigned: true }).notNull().default(0),
    sliceDetailJson: json('slice_detail_json').$type<BillingSliceItem[]>(),
    loadDetected: boolean('load_detected').notNull().default(false),
    lowPowerSince: datetime('low_power_since', { fsp: 3 }),
    stopReason: varchar('stop_reason', { length: 32 }),
    settleIdempotencyKey: varchar('settle_idempotency_key', { length: 80 }),
    paidAt: datetime('paid_at', { fsp: 3 }),
    chargingStartedAt: datetime('charging_started_at', { fsp: 3 }),
    endedAt: datetime('ended_at', { fsp: 3 }),
    settledAt: datetime('settled_at', { fsp: 3 }),
    version: int('version', { unsigned: true }).notNull().default(0),
    createdAt: datetime('created_at', { fsp: 3 }).notNull(),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull(),
  },
  (t) => [
    uniqueIndex('uk_order_no').on(t.orderNo),
    uniqueIndex('uk_wx_out_trade_no').on(t.wxOutTradeNo),
    uniqueIndex('uk_wx_transaction_id').on(t.wxTransactionId),
    uniqueIndex('uk_wx_out_refund_no').on(t.wxOutRefundNo),
    uniqueIndex('uk_settle_idempotency_key').on(t.settleIdempotencyKey),
    index('idx_status_guardian').on(t.status, t.chargingStartedAt, t.lowPowerSince),
    index('idx_emp_created').on(t.employeeId, t.createdAt),
    index('idx_settled_month').on(t.settledAt, t.status, t.employeeId),
  ]
);

export const meterMinuteSnapshots = mysqlTable(
  'meter_minute_snapshots',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    orderId: bigint('order_id', { mode: 'number', unsigned: true }).notNull(),
    chargerId: bigint('charger_id', { mode: 'number', unsigned: true }).notNull(),
    snapshotTs: datetime('snapshot_ts', { fsp: 3 }).notNull(),
    totalKwh: decimal('total_kwh', { precision: 12, scale: 3 }).notNull(),
    powerW: decimal('power_w', { precision: 10, scale: 1 }).notNull(),
    voltageV: decimal('voltage_v', { precision: 6, scale: 1 }).notNull(),
    currentA: decimal('current_a', { precision: 6, scale: 2 }).notNull(),
    slotCode: varchar('slot_code', { length: 16 }).notNull(),
    unitPriceFen: int('unit_price_fen', { unsigned: true }).notNull(),
    sourceType: varchar('source_type', { length: 20 }).notNull(),
  },
  (t) => [
    uniqueIndex('uk_order_ts_source').on(t.orderId, t.snapshotTs, t.sourceType),
    index('idx_charger_ts').on(t.chargerId, t.snapshotTs),
  ]
);

export const deviceCommandLogs = mysqlTable(
  'device_command_logs',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    cmdId: varchar('cmd_id', { length: 40 }).notNull(),
    chargerId: bigint('charger_id', { mode: 'number', unsigned: true }).notNull(),
    orderNo: varchar('order_no', { length: 40 }),
    cmdAction: varchar('cmd_action', { length: 16 }).notNull(),
    triggerBy: varchar('trigger_by', { length: 32 }).notNull(),
    rawTxPayload: text('raw_tx_payload').notNull(),
    rawRxAck: text('raw_rx_ack'),
    ackStatus: varchar('ack_status', { length: 16 }).notNull().default('PENDING'),
    latencyMs: int('latency_ms', { unsigned: true }),
    createdAt: datetime('created_at', { fsp: 3 }).notNull(),
  },
  (t) => [
    uniqueIndex('uk_cmd_id').on(t.cmdId),
    index('idx_charger_created').on(t.chargerId, t.createdAt),
    index('idx_order_no').on(t.orderNo),
  ]
);

export const reconciliationBatches = mysqlTable(
  'reconciliation_batches',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    batchNo: varchar('batch_no', { length: 32 }).notNull(),
    periodType: varchar('period_type', { length: 16 }).notNull(),
    periodStart: date('period_start').notNull(),
    periodEnd: date('period_end').notNull(),
    orderCount: int('order_count', { unsigned: true }).notNull().default(0),
    sumOrderKwh: decimal('sum_order_kwh', { precision: 12, scale: 3 }).notNull().default('0.000'),
    sumMeterDeltaKwh: decimal('sum_meter_delta_kwh', { precision: 12, scale: 3 })
      .notNull()
      .default('0.000'),
    kwhDiff: decimal('kwh_diff', { precision: 12, scale: 3 }).notNull().default('0.000'),
    sumPrepayFen: bigint('sum_prepay_fen', { mode: 'number' }).notNull().default(0),
    sumActualFen: bigint('sum_actual_fen', { mode: 'number' }).notNull().default(0),
    sumRefundFen: bigint('sum_refund_fen', { mode: 'number' }).notNull().default(0),
    wxBillNetFen: bigint('wx_bill_net_fen', { mode: 'number' }),
    checkResult: varchar('check_result', { length: 16 }).notNull().default('MATCHED'),
    remark: varchar('remark', { length: 255 }),
    createdAt: datetime('created_at', { fsp: 3 }).notNull(),
  },
  (t) => [
    uniqueIndex('uk_batch_no').on(t.batchNo),
    uniqueIndex('uk_period').on(t.periodType, t.periodStart, t.periodEnd),
  ]
);

export const systemAuditLogs = mysqlTable(
  'system_audit_logs',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    operatorId: bigint('operator_id', { mode: 'number', unsigned: true }).notNull(),
    actionType: varchar('action_type', { length: 32 }).notNull(),
    targetId: varchar('target_id', { length: 64 }).notNull(),
    beforeJson: json('before_json'),
    afterJson: json('after_json'),
    clientIp: varchar('client_ip', { length: 45 }),
    createdAt: datetime('created_at', { fsp: 3 }).notNull(),
  },
  (t) => [index('idx_action_created').on(t.actionType, t.createdAt)]
);

export const adminRolePermissions = mysqlTable('admin_role_permissions', {
  roleCode: varchar('role_code', { length: 24 }).primaryKey(),
  roleName: varchar('role_name', { length: 32 }).notNull(),
  description: varchar('description', { length: 120 }).notNull().default(''),
  isSystem: boolean('is_system').notNull().default(true),
  permissionsJson: json('permissions_json').$type<AdminPermission[]>().notNull(),
  updatedAt: datetime('updated_at', { fsp: 3 }).notNull(),
});

export const adminAccounts = mysqlTable(
  'admin_accounts',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    username: varchar('username', { length: 32 }).notNull(),
    displayName: varchar('display_name', { length: 32 }).notNull(),
    passwordHash: varchar('password_hash', { length: 255 }).notNull(),
    role: varchar('role', { length: 24 }).notNull().default('ADMIN'),
    status: varchar('status', { length: 16 }).notNull().default('ACTIVE'),
    isBuiltin: boolean('is_builtin').notNull().default(false),
    lastLoginAt: datetime('last_login_at', { fsp: 3 }),
    createdAt: datetime('created_at', { fsp: 3 }).notNull(),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull(),
  },
  (t) => [uniqueIndex('uk_admin_username').on(t.username)]
);

export const visitorPolicies = mysqlTable('visitor_policies', {
  id: tinyint('id', { unsigned: true }).primaryKey(),
  enabled: boolean('enabled').notNull().default(true),
  requirePassCode: boolean('require_pass_code').notNull().default(false),
  pricingMode: varchar('pricing_mode', { length: 16 }).notNull().default('SURCHARGE'),
  surchargeFen: int('surcharge_fen', { unsigned: true }).notNull().default(40),
  flatPriceFen: int('flat_price_fen', { unsigned: true }).notNull().default(120),
  prepayAmountFen: int('prepay_amount_fen', { unsigned: true }).notNull().default(5000),
  maxDailyHours: tinyint('max_daily_hours', { unsigned: true }).notNull().default(6),
  allowedChargersJson: json('allowed_chargers_json').$type<string[]>().notNull(),
  updatedAt: datetime('updated_at', { fsp: 3 }).notNull(),
});

export const visitorPasses = mysqlTable(
  'visitor_passes',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    passCode: varchar('pass_code', { length: 16 }).notNull(),
    visitorName: varchar('visitor_name', { length: 32 }).notNull(),
    phone: varchar('phone', { length: 20 }).notNull(),
    companyName: varchar('company_name', { length: 64 }).notNull().default(''),
    plateNo: varchar('plate_no', { length: 16 }),
    allowedChargerCode: varchar('allowed_charger_code', { length: 32 }),
    status: varchar('status', { length: 16 }).notNull().default('ACTIVE'),
    expiresAt: datetime('expires_at', { fsp: 3 }).notNull(),
    issuedBy: varchar('issued_by', { length: 32 }).notNull(),
    remark: varchar('remark', { length: 120 }).notNull().default(''),
    createdAt: datetime('created_at', { fsp: 3 }).notNull(),
  },
  (t) => [
    uniqueIndex('uk_visitor_pass_code').on(t.passCode),
    index('idx_visitor_status_exp').on(t.status, t.expiresAt),
  ]
);

export const departments = mysqlTable(
  'departments',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    deptCode: varchar('dept_code', { length: 32 }).notNull(),
    deptName: varchar('dept_name', { length: 64 }).notNull(),
    leaderName: varchar('leader_name', { length: 32 }).notNull().default(''),
    phone: varchar('phone', { length: 20 }),
    sortOrder: int('sort_order', { unsigned: true }).notNull().default(10),
    status: varchar('status', { length: 16 }).notNull().default('ACTIVE'),
    remark: varchar('remark', { length: 120 }).notNull().default(''),
    createdAt: datetime('created_at', { fsp: 3 }).notNull(),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull(),
  },
  (t) => [
    uniqueIndex('uk_dept_code').on(t.deptCode),
    uniqueIndex('uk_dept_name').on(t.deptName),
  ]
);
