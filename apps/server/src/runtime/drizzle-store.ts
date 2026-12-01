import { Decimal } from 'decimal.js';
import { and, desc, eq, gte, inArray, lt } from 'drizzle-orm';
import type mysql from 'mysql2/promise';
import {
  CHARGER_ONLINE_WINDOW_MS,
  DEFAULT_PREPAY_AMOUNT_FEN,
  DEFAULT_ROLE_PERMISSIONS,
  type AdminAccountDto,
  type AdminPermission,
  type AuditActionType,
  type AuditLogDto,
  type ChargerOpStatus,
  type CreateVisitorPassRequest,
  type DepartmentDto,
  type DriverType,
  type EmployeeRole,
  type EmployeeStatus,
  type OrderStatus,
  type RelayState,
  type RolePermissionDto,
  type StopReason,
  type UpdateRolePermissionsRequest,
  type UpsertAdminAccountRequest,
  type UpsertDepartmentRequest,
  type UpsertEmployeeRequest,
  type VisitorPassDto,
  type VisitorPolicyDto,
} from '@tdcharge/shared';
import { matchTariffSlot, type RawMeterSnapshot } from '../billing/time-slice-calculator.js';
import type { TongdaMysqlDb } from '../db/client.js';
import {
  adminAccounts,
  adminRolePermissions,
  chargers,
  chargingOrders,
  departments,
  employees,
  meterMinuteSnapshots,
  systemAuditLogs,
  tariffConfigs,
  visitorPasses,
  visitorPolicies,
} from '../db/schema.js';
import type { AdminAuditEntry, AdminChargerMonitorDto } from '../modules/admin/admin-service.js';
import { hashPassword } from '../modules/auth/password.js';
import { HttpError } from '../modules/auth/rbac.js';
import {
  DEFAULT_DEPARTMENTS,
  DEFAULT_ROLE_META,
  DEFAULT_VISITOR_POLICY,
  type AdminAccountWithHash,
  type AuditLogFilter,
  type DepartmentFilter,
  type VisitorPassFilter,
} from '../modules/platform/platform-repository.js';
import type { MonthlyReportRow, ReportQueryWindow } from '../modules/report/export-service.js';
import type { TariffConfigRecord } from '../modules/tariff/tariff-service.js';
import type { EmployeeRecord, WhitelistListFilter } from '../modules/whitelist/whitelist-service.js';
import type { ChargerStateRecord, OrderRecord } from '../order/order-lifecycle.js';
import { DEFAULT_TONGDA_TARIFF_SLOTS } from './in-memory-store.js';
import type { IotChargerSnapshot, OrderGuardianMeta, TongdaRuntimeStore } from './store-port.js';

/**
 * 生产级 Drizzle ORM + MySQL 8.0 持久化仓储实现：
 * 完整实现 TongdaRuntimeStore 全部 6 组领域仓储与 IoT 运行时读写接口。
 */
export class DrizzleMysqlTongdaStore implements TongdaRuntimeStore {
  constructor(
    private readonly db: TongdaMysqlDb,
    private readonly now: () => number = () => Date.now()
  ) {}

  /** 确保 RBAC、后台账号与访客充电扩展表存在（兼容已有 MySQL 库热升级） */
  async ensureExtendedSchema(pool: mysql.Pool): Promise<void> {
    const ddlStatements = [
      `CREATE TABLE IF NOT EXISTS \`admin_role_permissions\` (
        \`role_code\` VARCHAR(24) NOT NULL,
        \`role_name\` VARCHAR(32) NOT NULL,
        \`description\` VARCHAR(120) NOT NULL DEFAULT '',
        \`is_system\` TINYINT(1) NOT NULL DEFAULT 1,
        \`permissions_json\` JSON NOT NULL,
        \`updated_at\` DATETIME(3) NOT NULL,
        PRIMARY KEY (\`role_code\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,
      `CREATE TABLE IF NOT EXISTS \`admin_accounts\` (
        \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`username\` VARCHAR(32) NOT NULL,
        \`display_name\` VARCHAR(32) NOT NULL,
        \`password_hash\` VARCHAR(255) NOT NULL,
        \`role\` VARCHAR(24) NOT NULL DEFAULT 'ADMIN',
        \`status\` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
        \`is_builtin\` TINYINT(1) NOT NULL DEFAULT 0,
        \`last_login_at\` DATETIME(3) NULL,
        \`created_at\` DATETIME(3) NOT NULL,
        \`updated_at\` DATETIME(3) NOT NULL,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uk_admin_username\` (\`username\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,
      `CREATE TABLE IF NOT EXISTS \`visitor_policies\` (
        \`id\` TINYINT UNSIGNED NOT NULL,
        \`enabled\` TINYINT(1) NOT NULL DEFAULT 1,
        \`require_pass_code\` TINYINT(1) NOT NULL DEFAULT 0,
        \`pricing_mode\` VARCHAR(16) NOT NULL DEFAULT 'SURCHARGE',
        \`surcharge_fen\` INT UNSIGNED NOT NULL DEFAULT 40,
        \`flat_price_fen\` INT UNSIGNED NOT NULL DEFAULT 120,
        \`prepay_amount_fen\` INT UNSIGNED NOT NULL DEFAULT 5000,
        \`max_daily_hours\` TINYINT UNSIGNED NOT NULL DEFAULT 6,
        \`allowed_chargers_json\` JSON NOT NULL,
        \`updated_at\` DATETIME(3) NOT NULL,
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,
      `CREATE TABLE IF NOT EXISTS \`visitor_passes\` (
        \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`pass_code\` VARCHAR(16) NOT NULL,
        \`visitor_name\` VARCHAR(32) NOT NULL,
        \`phone\` VARCHAR(20) NOT NULL,
        \`company_name\` VARCHAR(64) NOT NULL DEFAULT '',
        \`plate_no\` VARCHAR(16) NULL,
        \`allowed_charger_code\` VARCHAR(32) NULL,
        \`status\` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
        \`expires_at\` DATETIME(3) NOT NULL,
        \`issued_by\` VARCHAR(32) NOT NULL,
        \`remark\` VARCHAR(120) NOT NULL DEFAULT '',
        \`created_at\` DATETIME(3) NOT NULL,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uk_visitor_pass_code\` (\`pass_code\`),
        KEY \`idx_visitor_status_exp\` (\`status\`, \`expires_at\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,
      `CREATE TABLE IF NOT EXISTS \`departments\` (
        \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`dept_code\` VARCHAR(32) NOT NULL,
        \`dept_name\` VARCHAR(64) NOT NULL,
        \`leader_name\` VARCHAR(32) NOT NULL DEFAULT '',
        \`phone\` VARCHAR(20) NULL,
        \`sort_order\` INT UNSIGNED NOT NULL DEFAULT 10,
        \`status\` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
        \`remark\` VARCHAR(120) NOT NULL DEFAULT '',
        \`created_at\` DATETIME(3) NOT NULL,
        \`updated_at\` DATETIME(3) NOT NULL,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uk_dept_code\` (\`dept_code\`),
        UNIQUE KEY \`uk_dept_name\` (\`dept_name\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,
    ];
    for (const ddl of ddlStatements) {
      await pool.query(ddl);
    }
  }

  /** 若空库则初始化通达集团 3+1 台桩台账、首版光伏分时电价、默认角色权限与超管账号 admin/admin123 */
  async seedIfEmpty(nowMs: number = this.now()): Promise<void> {
    const existingChargers = await this.db.select({ id: chargers.id }).from(chargers).limit(1);
    if (existingChargers.length === 0) {
      const ts = new Date(nowMs);
      const gw = 'USR-GW-TD01';
      await this.db.insert(chargers).values([
        {
          chargerCode: 'TD-AC01',
          chargerName: '车棚东侧 01 号桩',
          qrToken: 'qr_td_ac01',
          driverType: 'USR_MODBUS_MQTT',
          endpointSn: gw,
          modbusSlaveId: 1,
          breakerSn: 'BRK-TD-001',
          opStatus: 'IDLE',
          relayState: 'OPEN',
          createdAt: ts,
          updatedAt: ts,
        },
        {
          chargerCode: 'TD-AC02',
          chargerName: '车棚中部 02 号桩',
          qrToken: 'qr_td_ac02',
          driverType: 'USR_MODBUS_MQTT',
          endpointSn: gw,
          modbusSlaveId: 2,
          breakerSn: 'BRK-TD-002',
          opStatus: 'IDLE',
          relayState: 'OPEN',
          createdAt: ts,
          updatedAt: ts,
        },
        {
          chargerCode: 'TD-AC03',
          chargerName: '车棚西侧 03 号桩',
          qrToken: 'qr_td_ac03',
          driverType: 'USR_MODBUS_MQTT',
          endpointSn: gw,
          modbusSlaveId: 3,
          breakerSn: 'BRK-TD-003',
          opStatus: 'IDLE',
          relayState: 'OPEN',
          createdAt: ts,
          updatedAt: ts,
        },
        {
          chargerCode: 'TD-SPARE04',
          chargerName: '现场冷备断路器 04',
          qrToken: 'qr_td_spare04',
          driverType: 'USR_MODBUS_MQTT',
          endpointSn: gw,
          modbusSlaveId: 4,
          breakerSn: 'BRK-TD-004',
          opStatus: 'SPARE',
          relayState: 'OPEN',
          createdAt: ts,
          updatedAt: ts,
        },
      ]);
    }

    const existingTariff = await this.db.select({ id: tariffConfigs.id }).from(tariffConfigs).limit(1);
    if (existingTariff.length === 0) {
      await this.db.insert(tariffConfigs).values({
        versionNo: 1,
        defaultPrepayFen: DEFAULT_PREPAY_AMOUNT_FEN,
        timeSlotsJson: DEFAULT_TONGDA_TARIFF_SLOTS,
        isActive: true,
        updatedBy: 1,
        effectiveFrom: new Date(nowMs),
      });
    }

    const ts = new Date(nowMs);
    const existingRoles = await this.db
      .select({ roleCode: adminRolePermissions.roleCode })
      .from(adminRolePermissions)
      .limit(1);
    if (existingRoles.length === 0) {
      await this.db.insert(adminRolePermissions).values(
        DEFAULT_ROLE_META.map((m) => ({
          roleCode: m.roleCode,
          roleName: m.roleName,
          description: m.description,
          isSystem: true,
          permissionsJson: [...(DEFAULT_ROLE_PERMISSIONS[m.roleCode] ?? [])],
          updatedAt: ts,
        }))
      );
    } else {
      // 确保已初始化库中的超级管理员始终同步拥有全部最新权限码
      const [superRow] = await this.db
        .select()
        .from(adminRolePermissions)
        .where(eq(adminRolePermissions.roleCode, 'SUPER_ADMIN'))
        .limit(1);
      const fullSuperPerms = [...(DEFAULT_ROLE_PERMISSIONS.SUPER_ADMIN ?? [])];
      if (superRow && Array.isArray(superRow.permissionsJson)) {
        const merged = [...new Set([...superRow.permissionsJson, ...fullSuperPerms])];
        if (merged.length !== superRow.permissionsJson.length) {
          await this.db
            .update(adminRolePermissions)
            .set({ permissionsJson: merged, updatedAt: ts })
            .where(eq(adminRolePermissions.roleCode, 'SUPER_ADMIN'));
        }
      }
    }

    const [existingSuperAdmin] = await this.db
      .select({ id: adminAccounts.id, displayName: adminAccounts.displayName })
      .from(adminAccounts)
      .where(eq(adminAccounts.username, 'admin'))
      .limit(1);
    if (!existingSuperAdmin) {
      await this.db.insert(adminAccounts).values({
        username: 'admin',
        displayName: '超级管理员',
        passwordHash: hashPassword('admin123'),
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
        isBuiltin: true,
        lastLoginAt: null,
        createdAt: ts,
        updatedAt: ts,
      });
    } else if (existingSuperAdmin.displayName === '系统超级管理员') {
      // 存量库迁移：旧默认显示名改为「超级管理员」
      await this.db
        .update(adminAccounts)
        .set({ displayName: '超级管理员', updatedAt: ts })
        .where(eq(adminAccounts.username, 'admin'));
    }

    const existingVisitorPolicy = await this.db
      .select({ id: visitorPolicies.id })
      .from(visitorPolicies)
      .where(eq(visitorPolicies.id, 1))
      .limit(1);
    if (existingVisitorPolicy.length === 0) {
      await this.db.insert(visitorPolicies).values({
        id: 1,
        enabled: DEFAULT_VISITOR_POLICY.enabled,
        requirePassCode: DEFAULT_VISITOR_POLICY.requirePassCode,
        pricingMode: DEFAULT_VISITOR_POLICY.pricingMode,
        surchargeFen: DEFAULT_VISITOR_POLICY.surchargeFen,
        flatPriceFen: DEFAULT_VISITOR_POLICY.flatPriceFen,
        prepayAmountFen: DEFAULT_VISITOR_POLICY.prepayAmountFen,
        maxDailyHours: DEFAULT_VISITOR_POLICY.maxDailyHours,
        allowedChargersJson: [...DEFAULT_VISITOR_POLICY.allowedChargerCodes],
        updatedAt: ts,
      });
    }

    const existingPass = await this.db.select({ id: visitorPasses.id }).from(visitorPasses).limit(1);
    if (existingPass.length === 0) {
      await this.db.insert(visitorPasses).values({
        passCode: 'TDV2026',
        visitorName: '王经理',
        phone: '13900008866',
        companyName: '川渝光伏维保合作单位',
        plateNo: '川AD99201',
        allowedChargerCode: 'TD-AC03',
        status: 'ACTIVE',
        expiresAt: new Date(nowMs + 72 * 3600_000),
        issuedBy: 'admin',
        remark: '现场设备巡检临时充电授权',
        createdAt: ts,
      });
    }

    const existingAudit = await this.db.select({ id: systemAuditLogs.id }).from(systemAuditLogs).limit(1);
    if (existingAudit.length === 0) {
      await this.db.insert(systemAuditLogs).values([
        {
          operatorId: 1,
          actionType: 'TARIFF_UPDATE',
          targetId: 'tariff_v1',
          beforeJson: null,
          afterJson: { versionNo: 1, pvPriceFen: 50, gridPriceFen: 90 },
          clientIp: '127.0.0.1',
          createdAt: new Date(nowMs - 3600_000),
        },
        {
          operatorId: 1,
          actionType: 'VISITOR_CONFIG',
          targetId: 'visitor_policy',
          beforeJson: null,
          afterJson: { enabled: true, pricingMode: 'SURCHARGE', surchargeFen: 40 },
          clientIp: '127.0.0.1',
          createdAt: new Date(nowMs - 1800_000),
        },
      ]);
    }

    const existingDepts = await this.db.select({ id: departments.id }).from(departments).limit(1);
    if (existingDepts.length === 0) {
      await this.db.insert(departments).values(
        DEFAULT_DEPARTMENTS.map((d) => ({
          deptCode: d.deptCode,
          deptName: d.deptName,
          leaderName: d.leaderName,
          phone: d.phone,
          sortOrder: d.sortOrder,
          status: 'ACTIVE',
          remark: d.remark,
          createdAt: ts,
          updatedAt: ts,
        }))
      );
    }
  }

  private mapChargerMonitor(row: typeof chargers.$inferSelect): AdminChargerMonitorDto {
    const nowMs = this.now();
    const lastSeenMs = row.lastSeenAt ? row.lastSeenAt.getTime() : null;
    const isOnline = lastSeenMs !== null && nowMs - lastSeenMs <= CHARGER_ONLINE_WINDOW_MS;
    const rawOp = row.opStatus as ChargerOpStatus;
    return {
      id: row.id,
      chargerCode: row.chargerCode,
      chargerName: row.chargerName,
      driverType: row.driverType as DriverType,
      opStatus: rawOp === 'SPARE' ? 'SPARE' : isOnline ? rawOp : 'OFFLINE',
      relayState: row.relayState as RelayState,
      lastTotalKwh: row.lastTotalKwh,
      lastPowerW: Number(row.lastPowerW),
      lastVoltageV: Number(row.lastVoltageV),
      lastCurrentA: Number(row.lastCurrentA),
      currentOrderNo: row.currentOrderNo,
      lastSeenAt: row.lastSeenAt ? row.lastSeenAt.toISOString() : null,
      isOnline,
      endpointSn: row.endpointSn,
      modbusSlaveId: row.modbusSlaveId,
      breakerSn: row.breakerSn,
    };
  }

  private mapIotCharger(row: typeof chargers.$inferSelect): IotChargerSnapshot {
    return {
      chargerId: row.id,
      chargerCode: row.chargerCode,
      endpointSn: row.endpointSn,
      modbusSlaveId: row.modbusSlaveId,
      driverType: row.driverType as DriverType,
      opStatus: row.opStatus as ChargerOpStatus,
      relayState: row.relayState as RelayState,
      lastTotalKwh: row.lastTotalKwh,
      lastPowerW: Number(row.lastPowerW),
      lastVoltageV: Number(row.lastVoltageV),
      lastCurrentA: Number(row.lastCurrentA),
      currentOrderNo: row.currentOrderNo,
      lastSeenAtMs: row.lastSeenAt ? row.lastSeenAt.getTime() : null,
    };
  }

  private mapEmployee(row: typeof employees.$inferSelect): EmployeeRecord {
    return {
      id: row.id,
      empNo: row.empNo,
      empName: row.empName,
      phone: row.phone,
      deptName: row.deptName,
      plateNo: row.plateNo,
      wxOpenid: row.wxOpenid,
      role: row.role as EmployeeRole,
      status: row.status as EmployeeStatus,
    };
  }

  private mapOrder(
    row: typeof chargingOrders.$inferSelect,
    chargerMeta: { chargerCode: string; endpointSn: string; modbusSlaveId: number }
  ): OrderRecord {
    const hasBill = row.settledAt !== null || row.status === 'COMPLETED' || row.status === 'REFUNDED_ABNORMAL';
    return {
      orderNo: row.orderNo,
      chargerId: row.chargerId,
      chargerCode: chargerMeta.chargerCode,
      endpointSn: chargerMeta.endpointSn,
      modbusSlaveId: chargerMeta.modbusSlaveId,
      employeeId: row.employeeId,
      status: row.status as OrderStatus,
      prepayAmountFen: row.prepayAmountFen,
      wxTransactionId: row.wxTransactionId,
      wxOutRefundNo: row.wxOutRefundNo,
      wxRefundId: row.wxRefundId,
      tariffSlots: row.tariffSnapshotJson,
      startKwh: row.startKwh,
      endKwh: row.endKwh,
      bill: hasBill
        ? {
            totalKwh: row.totalKwh,
            pvKwh: row.pvKwh,
            gridKwh: row.gridKwh,
            actualAmountFen: row.actualAmountFen,
            refundAmountFen: row.refundAmountFen,
            slices: row.sliceDetailJson ?? [],
          }
        : null,
      stopReason: row.stopReason as StopReason | null,
      settleIdempotencyKey: row.settleIdempotencyKey,
      paidAtMs: row.paidAt ? row.paidAt.getTime() : null,
      chargingStartedAtMs: row.chargingStartedAt ? row.chargingStartedAt.getTime() : null,
      endedAtMs: row.endedAt ? row.endedAt.getTime() : null,
      settledAtMs: row.settledAt ? row.settledAt.getTime() : null,
    };
  }

  private async resolveChargerMeta(
    chargerId: number
  ): Promise<{ chargerCode: string; endpointSn: string; modbusSlaveId: number }> {
    const [row] = await this.db.select().from(chargers).where(eq(chargers.id, chargerId)).limit(1);
    return row
      ? { chargerCode: row.chargerCode, endpointSn: row.endpointSn, modbusSlaveId: row.modbusSlaveId }
      : { chargerCode: String(chargerId), endpointSn: '', modbusSlaveId: 1 };
  }

  // --- AdminRepository & OrderLifecycleRepository(getCharger) ---
  async listChargers(): Promise<AdminChargerMonitorDto[]> {
    const rows = await this.db.select().from(chargers);
    return rows.map((r) => this.mapChargerMonitor(r));
  }

  async getCharger(chargerId: number): Promise<(AdminChargerMonitorDto & ChargerStateRecord) | null> {
    const [row] = await this.db.select().from(chargers).where(eq(chargers.id, chargerId)).limit(1);
    if (!row) return null;
    const monitor = this.mapChargerMonitor(row);
    return {
      ...monitor,
      chargerId: row.id,
      lastSeenAtMs: row.lastSeenAt ? row.lastSeenAt.getTime() : null,
    };
  }

  async writeAuditLog(entry: AdminAuditEntry): Promise<void> {
    await this.db.insert(systemAuditLogs).values({
      operatorId: entry.operatorId,
      actionType: entry.actionType,
      targetId: entry.targetId,
      beforeJson: entry.beforeJson,
      afterJson: entry.afterJson,
      clientIp: entry.clientIp,
      createdAt: new Date(this.now()),
    });
  }

  // --- IoT port ---
  async getIotCharger(chargerId: number): Promise<IotChargerSnapshot | null> {
    const [row] = await this.db.select().from(chargers).where(eq(chargers.id, chargerId)).limit(1);
    return row ? this.mapIotCharger(row) : null;
  }

  async findIotChargerByEndpointSlave(
    endpointSn: string,
    slaveId: number
  ): Promise<IotChargerSnapshot | null> {
    const [row] = await this.db
      .select()
      .from(chargers)
      .where(and(eq(chargers.endpointSn, endpointSn), eq(chargers.modbusSlaveId, slaveId)))
      .limit(1);
    return row ? this.mapIotCharger(row) : null;
  }

  async updateChargerTelemetry(params: {
    chargerId: number;
    relayState: 'OPEN' | 'CLOSED';
    totalKwh: string;
    powerW: number;
    voltageV: number;
    currentA: number;
    seenAtMs: number;
  }): Promise<void> {
    const [existing] = await this.db
      .select({ opStatus: chargers.opStatus, currentOrderNo: chargers.currentOrderNo })
      .from(chargers)
      .where(eq(chargers.id, params.chargerId))
      .limit(1);
    if (!existing) return;
    const nextStatus =
      existing.opStatus === 'OFFLINE' && existing.currentOrderNo === null
        ? 'IDLE'
        : existing.opStatus;
    const nowDate = new Date(params.seenAtMs);
    await this.db
      .update(chargers)
      .set({
        relayState: params.relayState,
        lastTotalKwh: params.totalKwh,
        lastPowerW: params.powerW.toFixed(1),
        lastVoltageV: params.voltageV.toFixed(1),
        lastCurrentA: params.currentA.toFixed(2),
        opStatus: nextStatus,
        lastSeenAt: nowDate,
        updatedAt: nowDate,
      })
      .where(eq(chargers.id, params.chargerId));
  }

  async appendSnapshot(orderNo: string, snapshot: RawMeterSnapshot): Promise<void> {
    const [order] = await this.db
      .select()
      .from(chargingOrders)
      .where(eq(chargingOrders.orderNo, orderNo))
      .limit(1);
    if (!order) return;
    const [charger] = await this.db
      .select()
      .from(chargers)
      .where(eq(chargers.id, order.chargerId))
      .limit(1);
    const slot = matchTariffSlot(snapshot.tsMs, order.tariffSnapshotJson);
    await this.db
      .insert(meterMinuteSnapshots)
      .values({
        orderId: order.id,
        chargerId: order.chargerId,
        snapshotTs: new Date(snapshot.tsMs),
        totalKwh: snapshot.kwhStr,
        powerW: charger?.lastPowerW ?? '0.0',
        voltageV: charger?.lastVoltageV ?? '220.0',
        currentA: charger?.lastCurrentA ?? '0.00',
        slotCode: slot.code,
        unitPriceFen: slot.priceFen,
        sourceType: 'MINUTE_TICK',
      })
      .onDuplicateKeyUpdate({ set: { totalKwh: snapshot.kwhStr } });
  }

  async getGuardianMeta(orderNo: string): Promise<OrderGuardianMeta> {
    const [row] = await this.db
      .select({
        loadDetected: chargingOrders.loadDetected,
        lowPowerSince: chargingOrders.lowPowerSince,
      })
      .from(chargingOrders)
      .where(eq(chargingOrders.orderNo, orderNo))
      .limit(1);
    return {
      loadDetected: row?.loadDetected ?? false,
      lowPowerSinceMs: row?.lowPowerSince ? row.lowPowerSince.getTime() : null,
    };
  }

  async setGuardianMeta(orderNo: string, meta: OrderGuardianMeta): Promise<void> {
    await this.db
      .update(chargingOrders)
      .set({
        loadDetected: meta.loadDetected,
        lowPowerSince: meta.lowPowerSinceMs ? new Date(meta.lowPowerSinceMs) : null,
        updatedAt: new Date(this.now()),
      })
      .where(eq(chargingOrders.orderNo, orderNo));
  }

  async listChargingOrders(): Promise<OrderRecord[]> {
    const rows = await this.db
      .select()
      .from(chargingOrders)
      .where(eq(chargingOrders.status, 'CHARGING'));
    return Promise.all(rows.map(async (r) => this.mapOrder(r, await this.resolveChargerMeta(r.chargerId))));
  }

  async listPaidOpeningOrders(): Promise<OrderRecord[]> {
    const rows = await this.db
      .select()
      .from(chargingOrders)
      .where(eq(chargingOrders.status, 'PAID_OPENING'));
    return Promise.all(rows.map(async (r) => this.mapOrder(r, await this.resolveChargerMeta(r.chargerId))));
  }

  // --- WhitelistRepository ---
  async list(filter: WhitelistListFilter): Promise<EmployeeRecord[]> {
    const rows = await this.db.select().from(employees);
    const kw = filter.keyword?.trim().toLowerCase();
    return rows
      .map((r) => this.mapEmployee(r))
      .filter((e) => {
        if (filter.deptName && e.deptName !== filter.deptName) return false;
        if (filter.status && e.status !== filter.status) return false;
        if (kw) {
          return (
            e.empNo.toLowerCase().includes(kw) ||
            e.empName.toLowerCase().includes(kw) ||
            e.phone.includes(kw)
          );
        }
        return true;
      });
  }

  async findByEmpNo(empNo: string): Promise<EmployeeRecord | null> {
    const [row] = await this.db.select().from(employees).where(eq(employees.empNo, empNo)).limit(1);
    return row ? this.mapEmployee(row) : null;
  }

  async findByPhone(phone: string): Promise<EmployeeRecord | null> {
    const [row] = await this.db.select().from(employees).where(eq(employees.phone, phone)).limit(1);
    return row ? this.mapEmployee(row) : null;
  }

  async upsert(input: UpsertEmployeeRequest): Promise<EmployeeRecord> {
    const nowDate = new Date(this.now());
    const existing = await this.findByEmpNo(input.empNo);
    if (existing) {
      await this.db
        .update(employees)
        .set({
          empName: input.empName,
          phone: input.phone,
          deptName: input.deptName ?? '',
          plateNo: input.plateNo ?? null,
          role: input.role ?? 'EMPLOYEE',
          status: input.status ?? 'ACTIVE',
          updatedAt: nowDate,
        })
        .where(eq(employees.empNo, input.empNo));
    } else {
      await this.db.insert(employees).values({
        empNo: input.empNo,
        empName: input.empName,
        phone: input.phone,
        deptName: input.deptName ?? '',
        plateNo: input.plateNo ?? null,
        role: input.role ?? 'EMPLOYEE',
        status: input.status ?? 'ACTIVE',
        createdAt: nowDate,
        updatedAt: nowDate,
      });
    }
    const saved = await this.findByEmpNo(input.empNo);
    if (!saved) throw new Error(`写入员工记录失败: ${input.empNo}`);
    return saved;
  }

  async disable(empNo: string): Promise<boolean> {
    const existing = await this.findByEmpNo(empNo);
    if (!existing) return false;
    await this.db
      .update(employees)
      .set({ status: 'DISABLED', updatedAt: new Date(this.now()) })
      .where(eq(employees.empNo, empNo));
    return true;
  }

  async remove(empNo: string): Promise<EmployeeRecord | null> {
    const existing = await this.findByEmpNo(empNo);
    if (!existing) return null;
    const blockingOrders = await this.db
      .select({ orderNo: chargingOrders.orderNo })
      .from(chargingOrders)
      .where(
        and(
          eq(chargingOrders.employeeId, existing.id),
          inArray(chargingOrders.status, [
            'PAID_OPENING',
            'CHARGING',
            'STOPPING',
            'SETTLE_PENDING_SYNC',
            'SETTLING',
          ])
        )
      )
      .limit(1);
    if (blockingOrders.length > 0) {
      throw new HttpError(
        409,
        `员工 ${existing.empName}（${empNo}）存在进行中或未结算订单 ${blockingOrders[0]!.orderNo}，请先核销后再删除`
      );
    }
    await this.db.delete(employees).where(eq(employees.empNo, empNo));
    return existing;
  }

  // --- TariffRepository ---
  async getActive(): Promise<TariffConfigRecord | null> {
    const [row] = await this.db
      .select()
      .from(tariffConfigs)
      .where(eq(tariffConfigs.isActive, true))
      .orderBy(desc(tariffConfigs.versionNo))
      .limit(1);
    if (!row) return null;
    return {
      versionNo: row.versionNo,
      defaultPrepayFen: row.defaultPrepayFen,
      timeSlots: row.timeSlotsJson,
      isActive: row.isActive,
      updatedBy: row.updatedBy,
      effectiveFromMs: row.effectiveFrom.getTime(),
    };
  }

  async listVersions(): Promise<TariffConfigRecord[]> {
    const rows = await this.db
      .select()
      .from(tariffConfigs)
      .orderBy(desc(tariffConfigs.versionNo));
    return rows.map((row) => ({
      versionNo: row.versionNo,
      defaultPrepayFen: row.defaultPrepayFen,
      timeSlots: row.timeSlotsJson,
      isActive: row.isActive,
      updatedBy: row.updatedBy,
      effectiveFromMs: row.effectiveFrom.getTime(),
    }));
  }

  async saveNewVersion(record: TariffConfigRecord): Promise<TariffConfigRecord> {
    await this.db.transaction(async (tx) => {
      await tx.update(tariffConfigs).set({ isActive: false }).where(eq(tariffConfigs.isActive, true));
      await tx.insert(tariffConfigs).values({
        versionNo: record.versionNo,
        defaultPrepayFen: record.defaultPrepayFen,
        timeSlotsJson: record.timeSlots,
        isActive: true,
        updatedBy: record.updatedBy,
        effectiveFrom: new Date(record.effectiveFromMs),
      });
    });
    return record;
  }

  // --- OrderLifecycleRepository & EmployeeOrderStore ---
  async getOrder(orderNo: string): Promise<OrderRecord | null> {
    const [row] = await this.db
      .select()
      .from(chargingOrders)
      .where(eq(chargingOrders.orderNo, orderNo))
      .limit(1);
    if (!row) return null;
    return this.mapOrder(row, await this.resolveChargerMeta(row.chargerId));
  }

  async createOrder(order: OrderRecord): Promise<void> {
    const nowDate = new Date(this.now());
    const activeTariff = await this.getActive();
    await this.db.insert(chargingOrders).values({
      orderNo: order.orderNo,
      employeeId: order.employeeId,
      chargerId: order.chargerId,
      tariffVersionNo: activeTariff?.versionNo ?? 1,
      tariffSnapshotJson: order.tariffSlots,
      status: order.status,
      wxOutTradeNo: order.orderNo,
      prepayAmountFen: order.prepayAmountFen,
      createdAt: nowDate,
      updatedAt: nowDate,
    });
  }

  async saveOrder(order: OrderRecord): Promise<void> {
    await this.db
      .update(chargingOrders)
      .set({
        status: order.status,
        wxTransactionId: order.wxTransactionId,
        wxOutRefundNo: order.wxOutRefundNo,
        wxRefundId: order.wxRefundId,
        startKwh: order.startKwh,
        endKwh: order.endKwh,
        totalKwh: order.bill?.totalKwh ?? '0.000',
        pvKwh: order.bill?.pvKwh ?? '0.000',
        gridKwh: order.bill?.gridKwh ?? '0.000',
        actualAmountFen: order.bill?.actualAmountFen ?? 0,
        refundAmountFen: order.bill?.refundAmountFen ?? 0,
        sliceDetailJson: order.bill?.slices ?? null,
        stopReason: order.stopReason,
        settleIdempotencyKey: order.settleIdempotencyKey,
        paidAt: order.paidAtMs ? new Date(order.paidAtMs) : null,
        chargingStartedAt: order.chargingStartedAtMs ? new Date(order.chargingStartedAtMs) : null,
        endedAt: order.endedAtMs ? new Date(order.endedAtMs) : null,
        settledAt: order.settledAtMs ? new Date(order.settledAtMs) : null,
        updatedAt: new Date(this.now()),
      })
      .where(eq(chargingOrders.orderNo, order.orderNo));
  }

  async saveCharger(charger: ChargerStateRecord): Promise<void> {
    await this.db
      .update(chargers)
      .set({
        opStatus: charger.opStatus,
        relayState: charger.relayState,
        lastTotalKwh: charger.lastTotalKwh,
        currentOrderNo: charger.currentOrderNo,
        lastSeenAt: charger.lastSeenAtMs ? new Date(charger.lastSeenAtMs) : null,
        updatedAt: new Date(this.now()),
      })
      .where(eq(chargers.id, charger.chargerId));
  }

  async getOrderSnapshots(orderNo: string): Promise<RawMeterSnapshot[]> {
    const [order] = await this.db
      .select({ id: chargingOrders.id })
      .from(chargingOrders)
      .where(eq(chargingOrders.orderNo, orderNo))
      .limit(1);
    if (!order) return [];
    const rows = await this.db
      .select({
        snapshotTs: meterMinuteSnapshots.snapshotTs,
        totalKwh: meterMinuteSnapshots.totalKwh,
      })
      .from(meterMinuteSnapshots)
      .where(eq(meterMinuteSnapshots.orderId, order.id));
    return rows.map((r) => ({ tsMs: r.snapshotTs.getTime(), kwhStr: r.totalKwh }));
  }

  async findChargerByCode(chargerCode: string): Promise<AdminChargerMonitorDto | null> {
    const [row] = await this.db
      .select()
      .from(chargers)
      .where(eq(chargers.chargerCode, chargerCode))
      .limit(1);
    return row ? this.mapChargerMonitor(row) : null;
  }

  async listOrdersByEmployee(employeeId: number): Promise<OrderRecord[]> {
    const rows = await this.db
      .select()
      .from(chargingOrders)
      .where(eq(chargingOrders.employeeId, employeeId))
      .orderBy(desc(chargingOrders.createdAt));
    return Promise.all(rows.map(async (r) => this.mapOrder(r, await this.resolveChargerMeta(r.chargerId))));
  }

  async listAbnormalOrders(): Promise<OrderRecord[]> {
    const rows = await this.db
      .select()
      .from(chargingOrders)
      .where(inArray(chargingOrders.status, ['SETTLE_PENDING_SYNC', 'STOPPING']));
    return Promise.all(rows.map(async (r) => this.mapOrder(r, await this.resolveChargerMeta(r.chargerId))));
  }

  async bindEmployeeOpenid(empNo: string, wxOpenid: string): Promise<EmployeeRecord> {
    const nowDate = new Date(this.now());
    await this.db
      .update(employees)
      .set({ wxOpenid, boundAt: nowDate, updatedAt: nowDate })
      .where(eq(employees.empNo, empNo));
    const emp = await this.findByEmpNo(empNo);
    if (!emp) throw new Error(`未找到员工: ${empNo}`);
    return emp;
  }

  async findEmployeeById(employeeId: number): Promise<EmployeeRecord | null> {
    const [row] = await this.db
      .select()
      .from(employees)
      .where(eq(employees.id, employeeId))
      .limit(1);
    return row ? this.mapEmployee(row) : null;
  }

  // --- ReportRepository ---
  async listMonthlyRows(window: ReportQueryWindow): Promise<MonthlyReportRow[]> {
    const rows = await this.db
      .select()
      .from(chargingOrders)
      .where(
        and(
          eq(chargingOrders.status, 'COMPLETED'),
          gte(chargingOrders.settledAt, new Date(window.startMs)),
          lt(chargingOrders.settledAt, new Date(window.endMs))
        )
      );

    const byEmp = new Map<
      number,
      {
        emp: EmployeeRecord;
        chargeCount: number;
        pvKwh: Decimal;
        gridKwh: Decimal;
        prepayTotalFen: number;
        actualTotalFen: number;
        refundTotalFen: number;
        meterCheckedOrders: number;
        meterAbnormalOrders: number;
      }
    >();

    for (const order of rows) {
      const emp = await this.findEmployeeById(order.employeeId);
      if (!emp) continue;
      let acc = byEmp.get(emp.id);
      if (!acc) {
        acc = {
          emp,
          chargeCount: 0,
          pvKwh: new Decimal(0),
          gridKwh: new Decimal(0),
          prepayTotalFen: 0,
          actualTotalFen: 0,
          refundTotalFen: 0,
          meterCheckedOrders: 0,
          meterAbnormalOrders: 0,
        };
        byEmp.set(emp.id, acc);
      }
      acc.chargeCount += 1;
      acc.pvKwh = acc.pvKwh.plus(order.pvKwh);
      acc.gridKwh = acc.gridKwh.plus(order.gridKwh);
      acc.prepayTotalFen += order.prepayAmountFen;
      acc.actualTotalFen += order.actualAmountFen;
      acc.refundTotalFen += order.refundAmountFen;
      if (order.startKwh !== null && order.endKwh !== null) {
        acc.meterCheckedOrders += 1;
      } else {
        acc.meterAbnormalOrders += 1;
      }
    }

    return [...byEmp.values()].map((a) => ({
      empNo: a.emp.empNo,
      empName: a.emp.empName,
      deptName: a.emp.deptName,
      chargeCount: a.chargeCount,
      pvKwh: a.pvKwh.toFixed(3),
      gridKwh: a.gridKwh.toFixed(3),
      prepayTotalFen: a.prepayTotalFen,
      actualTotalFen: a.actualTotalFen,
      refundTotalFen: a.refundTotalFen,
      meterCheckedOrders: a.meterCheckedOrders,
      meterAbnormalOrders: a.meterAbnormalOrders,
    }));
  }

  // --- PlatformRepository (RBAC / Admin Accounts / Audit Logs / Visitors) ---
  async listRoles(): Promise<RolePermissionDto[]> {
    const rows = await this.db.select().from(adminRolePermissions);
    const order = ['SUPER_ADMIN', 'ADMIN', 'FINANCE', 'OPERATOR'];
    return rows
      .map((r) => ({
        roleCode: r.roleCode,
        roleName: r.roleName,
        description: r.description,
        isSystem: r.isSystem,
        permissions: Array.isArray(r.permissionsJson) ? r.permissionsJson : [],
        updatedAt: r.updatedAt.toISOString(),
      }))
      .sort((a, b) => {
        const ia = order.indexOf(a.roleCode);
        const ib = order.indexOf(b.roleCode);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      });
  }

  async getRolePermissions(roleCode: EmployeeRole): Promise<AdminPermission[]> {
    const [row] = await this.db
      .select()
      .from(adminRolePermissions)
      .where(eq(adminRolePermissions.roleCode, roleCode))
      .limit(1);
    if (row && Array.isArray(row.permissionsJson)) return [...row.permissionsJson];
    return [...(DEFAULT_ROLE_PERMISSIONS[roleCode] ?? [])];
  }

  async updateRolePermissions(
    roleCode: string,
    input: UpdateRolePermissionsRequest
  ): Promise<RolePermissionDto> {
    const [existing] = await this.db
      .select()
      .from(adminRolePermissions)
      .where(eq(adminRolePermissions.roleCode, roleCode))
      .limit(1);
    if (!existing) throw new HttpError(404, `未找到角色: ${roleCode}`);
    const perms = new Set<AdminPermission>(input.permissions);
    if (roleCode === 'SUPER_ADMIN') {
      perms.add('rbac:manage');
      perms.add('dashboard:view');
    }
    const nowDate = new Date(this.now());
    const nextRoleName = input.roleName ?? existing.roleName;
    const nextDesc = input.description ?? existing.description;
    const nextPerms = [...perms];
    await this.db
      .update(adminRolePermissions)
      .set({
        roleName: nextRoleName,
        description: nextDesc,
        permissionsJson: nextPerms,
        updatedAt: nowDate,
      })
      .where(eq(adminRolePermissions.roleCode, roleCode));
    return {
      roleCode,
      roleName: nextRoleName,
      description: nextDesc,
      isSystem: existing.isSystem,
      permissions: nextPerms,
      updatedAt: nowDate.toISOString(),
    };
  }

  private mapAdminAccountDto(row: typeof adminAccounts.$inferSelect): AdminAccountDto {
    return {
      id: row.id,
      username: row.username,
      displayName: row.displayName,
      role: row.role as AdminAccountDto['role'],
      status: row.status as AdminAccountDto['status'],
      isBuiltin: row.isBuiltin,
      lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async listAdminAccounts(): Promise<AdminAccountDto[]> {
    const rows = await this.db.select().from(adminAccounts).orderBy(adminAccounts.id);
    return rows.map((r) => this.mapAdminAccountDto(r));
  }

  async findAdminAccountByUsername(username: string): Promise<AdminAccountWithHash | null> {
    const [row] = await this.db
      .select()
      .from(adminAccounts)
      .where(eq(adminAccounts.username, username))
      .limit(1);
    if (!row) return null;
    return {
      ...this.mapAdminAccountDto(row),
      passwordHash: row.passwordHash,
    };
  }

  async upsertAdminAccount(
    input: UpsertAdminAccountRequest,
    passwordHash?: string
  ): Promise<AdminAccountDto> {
    const [existing] = await this.db
      .select()
      .from(adminAccounts)
      .where(eq(adminAccounts.username, input.username))
      .limit(1);
    const nowDate = new Date(this.now());
    if (existing) {
      if (existing.isBuiltin && input.status === 'DISABLED') {
        throw new HttpError(400, '内置超级管理员账号不可停用');
      }
      if (existing.isBuiltin && input.role !== 'SUPER_ADMIN') {
        throw new HttpError(400, '内置超级管理员角色不可降级');
      }
      await this.db
        .update(adminAccounts)
        .set({
          displayName: input.displayName,
          role: input.role,
          status: input.status,
          passwordHash: passwordHash ?? existing.passwordHash,
          updatedAt: nowDate,
        })
        .where(eq(adminAccounts.username, input.username));
    } else {
      if (!passwordHash) throw new HttpError(400, '新建后台账号必须设置初始密码');
      await this.db.insert(adminAccounts).values({
        username: input.username,
        displayName: input.displayName,
        passwordHash,
        role: input.role,
        status: input.status,
        isBuiltin: false,
        lastLoginAt: null,
        createdAt: nowDate,
        updatedAt: nowDate,
      });
    }
    const [saved] = await this.db
      .select()
      .from(adminAccounts)
      .where(eq(adminAccounts.username, input.username))
      .limit(1);
    if (!saved) throw new Error(`保存后台账号失败: ${input.username}`);
    return this.mapAdminAccountDto(saved);
  }

  async touchAdminAccountLogin(username: string, nowMs: number): Promise<void> {
    const ts = new Date(nowMs);
    await this.db
      .update(adminAccounts)
      .set({ lastLoginAt: ts, updatedAt: ts })
      .where(eq(adminAccounts.username, username));
  }

  async listAuditLogs(filter: AuditLogFilter = {}): Promise<AuditLogDto[]> {
    const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
    const rows = filter.actionType
      ? await this.db
          .select()
          .from(systemAuditLogs)
          .where(eq(systemAuditLogs.actionType, filter.actionType))
          .orderBy(desc(systemAuditLogs.createdAt), desc(systemAuditLogs.id))
          .limit(limit)
      : await this.db
          .select()
          .from(systemAuditLogs)
          .orderBy(desc(systemAuditLogs.createdAt), desc(systemAuditLogs.id))
          .limit(limit);

    const [empRows, adminRows] = await Promise.all([
      this.db.select({ id: employees.id, empNo: employees.empNo, empName: employees.empName }).from(employees),
      this.db
        .select({ id: adminAccounts.id, username: adminAccounts.username, displayName: adminAccounts.displayName })
        .from(adminAccounts),
    ]);
    const empById = new Map(empRows.map((e) => [e.id, e]));
    const adminById = new Map(adminRows.map((a) => [a.id, a]));
    const kw = filter.keyword?.trim().toLowerCase();

    return rows
      .map((r) => {
        const afterObj = (r.afterJson && typeof r.afterJson === 'object' ? r.afterJson : null) as
          | { operatorName?: string; operatorAccount?: string }
          | null;
        const adm = adminById.get(r.operatorId);
        const emp = empById.get(r.operatorId);
        const operatorName =
          afterObj?.operatorName ?? adm?.displayName ?? emp?.empName ?? `操作员#${r.operatorId}`;
        const operatorAccount =
          afterObj?.operatorAccount ?? adm?.username ?? emp?.empNo ?? String(r.operatorId);
        return {
          id: r.id,
          operatorId: r.operatorId,
          operatorName,
          operatorAccount,
          actionType: r.actionType as AuditActionType,
          targetId: r.targetId,
          beforeJson: r.beforeJson,
          afterJson: r.afterJson,
          clientIp: r.clientIp,
          createdAt: r.createdAt.toISOString(),
        };
      })
      .filter((log) => {
        if (!kw) return true;
        return (
          log.operatorName.toLowerCase().includes(kw) ||
          log.operatorAccount.toLowerCase().includes(kw) ||
          log.targetId.toLowerCase().includes(kw) ||
          JSON.stringify(log.afterJson ?? '').toLowerCase().includes(kw)
        );
      });
  }

  async getVisitorPolicy(): Promise<VisitorPolicyDto> {
    const [row] = await this.db.select().from(visitorPolicies).where(eq(visitorPolicies.id, 1)).limit(1);
    if (!row) {
      return {
        ...DEFAULT_VISITOR_POLICY,
        allowedChargerCodes: [...DEFAULT_VISITOR_POLICY.allowedChargerCodes],
      };
    }
    return {
      enabled: row.enabled,
      requirePassCode: row.requirePassCode,
      pricingMode: row.pricingMode === 'FLAT' ? 'FLAT' : 'SURCHARGE',
      surchargeFen: row.surchargeFen,
      flatPriceFen: row.flatPriceFen,
      prepayAmountFen: row.prepayAmountFen,
      maxDailyHours: row.maxDailyHours,
      allowedChargerCodes: Array.isArray(row.allowedChargersJson) ? row.allowedChargersJson : [],
    };
  }

  async updateVisitorPolicy(policy: VisitorPolicyDto): Promise<VisitorPolicyDto> {
    const nowDate = new Date(this.now());
    const [existing] = await this.db
      .select({ id: visitorPolicies.id })
      .from(visitorPolicies)
      .where(eq(visitorPolicies.id, 1))
      .limit(1);
    if (existing) {
      await this.db
        .update(visitorPolicies)
        .set({
          enabled: policy.enabled,
          requirePassCode: policy.requirePassCode,
          pricingMode: policy.pricingMode,
          surchargeFen: policy.surchargeFen,
          flatPriceFen: policy.flatPriceFen,
          prepayAmountFen: policy.prepayAmountFen,
          maxDailyHours: policy.maxDailyHours,
          allowedChargersJson: [...policy.allowedChargerCodes],
          updatedAt: nowDate,
        })
        .where(eq(visitorPolicies.id, 1));
    } else {
      await this.db.insert(visitorPolicies).values({
        id: 1,
        enabled: policy.enabled,
        requirePassCode: policy.requirePassCode,
        pricingMode: policy.pricingMode,
        surchargeFen: policy.surchargeFen,
        flatPriceFen: policy.flatPriceFen,
        prepayAmountFen: policy.prepayAmountFen,
        maxDailyHours: policy.maxDailyHours,
        allowedChargersJson: [...policy.allowedChargerCodes],
        updatedAt: nowDate,
      });
    }
    return this.getVisitorPolicy();
  }

  private mapVisitorPass(row: typeof visitorPasses.$inferSelect): VisitorPassDto {
    const nowMs = this.now();
    const rawStatus = row.status as VisitorPassDto['status'];
    const status = rawStatus === 'ACTIVE' && row.expiresAt.getTime() < nowMs ? 'EXPIRED' : rawStatus;
    return {
      id: row.id,
      passCode: row.passCode,
      visitorName: row.visitorName,
      phone: row.phone,
      companyName: row.companyName,
      plateNo: row.plateNo,
      allowedChargerCode: row.allowedChargerCode,
      status,
      expiresAt: row.expiresAt.toISOString(),
      issuedBy: row.issuedBy,
      remark: row.remark,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async listVisitorPasses(filter: VisitorPassFilter = {}): Promise<VisitorPassDto[]> {
    const rows = await this.db
      .select()
      .from(visitorPasses)
      .orderBy(desc(visitorPasses.createdAt), desc(visitorPasses.id));
    const kw = filter.keyword?.trim().toLowerCase();
    return rows
      .map((r) => this.mapVisitorPass(r))
      .filter((p) => {
        if (filter.status && p.status !== filter.status) return false;
        if (kw) {
          return (
            p.passCode.toLowerCase().includes(kw) ||
            p.visitorName.toLowerCase().includes(kw) ||
            p.phone.includes(kw) ||
            p.companyName.toLowerCase().includes(kw) ||
            (p.plateNo ?? '').toLowerCase().includes(kw)
          );
        }
        return true;
      });
  }

  async findVisitorPassByCode(passCode: string): Promise<VisitorPassDto | null> {
    const [row] = await this.db
      .select()
      .from(visitorPasses)
      .where(eq(visitorPasses.passCode, passCode.trim().toUpperCase()))
      .limit(1);
    return row ? this.mapVisitorPass(row) : null;
  }

  async createVisitorPass(input: CreateVisitorPassRequest, issuedBy: string): Promise<VisitorPassDto> {
    const nowMs = this.now();
    const code = `TDV${Math.floor(1000 + Math.random() * 9000)}`;
    const nowDate = new Date(nowMs);
    const expiresAt = new Date(nowMs + (input.validHours ?? 24) * 3600_000);
    await this.db.insert(visitorPasses).values({
      passCode: code,
      visitorName: input.visitorName,
      phone: input.phone,
      companyName: input.companyName ?? '',
      plateNo: input.plateNo ?? null,
      allowedChargerCode: input.allowedChargerCode || null,
      status: 'ACTIVE',
      expiresAt,
      issuedBy,
      remark: input.remark ?? '',
      createdAt: nowDate,
    });
    const saved = await this.findVisitorPassByCode(code);
    if (!saved) throw new Error(`生成访客通行码失败: ${code}`);
    return saved;
  }

  async revokeVisitorPass(passCode: string): Promise<VisitorPassDto> {
    const code = passCode.trim().toUpperCase();
    const existing = await this.findVisitorPassByCode(code);
    if (!existing) throw new HttpError(404, `未找到访客通行码: ${passCode}`);
    await this.db
      .update(visitorPasses)
      .set({ status: 'REVOKED' })
      .where(eq(visitorPasses.passCode, code));
    return { ...existing, status: 'REVOKED' };
  }

  private mapDepartment(row: typeof departments.$inferSelect, employeeCount: number): DepartmentDto {
    return {
      id: row.id,
      deptCode: row.deptCode,
      deptName: row.deptName,
      leaderName: row.leaderName,
      phone: row.phone,
      sortOrder: row.sortOrder,
      status: row.status as DepartmentDto['status'],
      remark: row.remark,
      employeeCount,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listDepartments(filter: DepartmentFilter = {}): Promise<DepartmentDto[]> {
    const [deptRows, empRows] = await Promise.all([
      this.db.select().from(departments),
      this.db.select({ deptName: employees.deptName }).from(employees),
    ]);
    const counts = new Map<string, number>();
    for (const e of empRows) {
      counts.set(e.deptName, (counts.get(e.deptName) ?? 0) + 1);
    }
    const kw = filter.keyword?.trim().toLowerCase();
    return deptRows
      .filter((d) => {
        if (filter.status && d.status !== filter.status) return false;
        if (kw) {
          return (
            d.deptCode.toLowerCase().includes(kw) ||
            d.deptName.toLowerCase().includes(kw) ||
            d.leaderName.toLowerCase().includes(kw)
          );
        }
        return true;
      })
      .map((d) => this.mapDepartment(d, counts.get(d.deptName) ?? 0))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  }

  async createDepartment(input: UpsertDepartmentRequest): Promise<DepartmentDto> {
    const [byCode] = await this.db
      .select({ id: departments.id })
      .from(departments)
      .where(eq(departments.deptCode, input.deptCode))
      .limit(1);
    if (byCode) throw new HttpError(409, `部门编码已存在: ${input.deptCode}`);
    const [byName] = await this.db
      .select({ id: departments.id })
      .from(departments)
      .where(eq(departments.deptName, input.deptName))
      .limit(1);
    if (byName) throw new HttpError(409, `部门名称已存在: ${input.deptName}`);

    const nowDate = new Date(this.now());
    await this.db.insert(departments).values({
      deptCode: input.deptCode,
      deptName: input.deptName,
      leaderName: input.leaderName ?? '',
      phone: input.phone?.trim() || null,
      sortOrder: input.sortOrder ?? 10,
      status: input.status ?? 'ACTIVE',
      remark: input.remark ?? '',
      createdAt: nowDate,
      updatedAt: nowDate,
    });
    const [saved] = await this.db
      .select()
      .from(departments)
      .where(eq(departments.deptCode, input.deptCode))
      .limit(1);
    if (!saved) throw new Error(`创建部门失败: ${input.deptCode}`);
    const empRows = await this.db
      .select({ id: employees.id })
      .from(employees)
      .where(eq(employees.deptName, saved.deptName));
    return this.mapDepartment(saved, empRows.length);
  }

  async updateDepartment(id: number, input: UpsertDepartmentRequest): Promise<DepartmentDto> {
    const [existing] = await this.db
      .select()
      .from(departments)
      .where(eq(departments.id, id))
      .limit(1);
    if (!existing) throw new HttpError(404, `未找到部门: ${id}`);

    const [byCode] = await this.db
      .select({ id: departments.id })
      .from(departments)
      .where(eq(departments.deptCode, input.deptCode))
      .limit(1);
    if (byCode && byCode.id !== id) throw new HttpError(409, `部门编码已存在: ${input.deptCode}`);
    const [byName] = await this.db
      .select({ id: departments.id })
      .from(departments)
      .where(eq(departments.deptName, input.deptName))
      .limit(1);
    if (byName && byName.id !== id) throw new HttpError(409, `部门名称已存在: ${input.deptName}`);

    const nowDate = new Date(this.now());
    await this.db
      .update(departments)
      .set({
        deptCode: input.deptCode,
        deptName: input.deptName,
        leaderName: input.leaderName ?? '',
        phone: input.phone?.trim() || null,
        sortOrder: input.sortOrder ?? existing.sortOrder,
        status: input.status ?? existing.status,
        remark: input.remark ?? '',
        updatedAt: nowDate,
      })
      .where(eq(departments.id, id));

    // 若部门更名，同步更新员工表所属部门名称，保持数据一致
    if (existing.deptName !== input.deptName) {
      await this.db
        .update(employees)
        .set({ deptName: input.deptName, updatedAt: nowDate })
        .where(eq(employees.deptName, existing.deptName));
    }

    const [saved] = await this.db.select().from(departments).where(eq(departments.id, id)).limit(1);
    if (!saved) throw new Error(`更新部门失败: ${id}`);
    const empRows = await this.db
      .select({ id: employees.id })
      .from(employees)
      .where(eq(employees.deptName, saved.deptName));
    return this.mapDepartment(saved, empRows.length);
  }

  async deleteDepartment(id: number): Promise<void> {
    const [existing] = await this.db
      .select()
      .from(departments)
      .where(eq(departments.id, id))
      .limit(1);
    if (!existing) throw new HttpError(404, `未找到部门: ${id}`);
    const empRows = await this.db
      .select({ id: employees.id })
      .from(employees)
      .where(eq(employees.deptName, existing.deptName));
    if (empRows.length > 0) {
      throw new HttpError(409, `部门「${existing.deptName}」下仍有 ${empRows.length} 名员工，请先转移员工或改为停用`);
    }
    await this.db.delete(departments).where(eq(departments.id, id));
  }
}
