import { Decimal } from 'decimal.js';
import {
  CHARGER_ONLINE_WINDOW_MS,
  DEFAULT_PREPAY_AMOUNT_FEN,
  DEFAULT_ROLE_PERMISSIONS,
  type AdminAccountDto,
  type AdminPermission,
  type AuditLogDto,
  type CreateVisitorPassRequest,
  type DepartmentDto,
  type EmployeeRole,
  type RolePermissionDto,
  type TariffSlot,
  type UpdateRolePermissionsRequest,
  type UpsertAdminAccountRequest,
  type UpsertDepartmentRequest,
  type UpsertEmployeeRequest,
  type VisitorPassDto,
  type VisitorPolicyDto,
} from '@tdcharge/shared';
import type { RawMeterSnapshot } from '../billing/time-slice-calculator.js';
import type {
  AdminAuditEntry,
  AdminChargerMonitorDto,
  AdminRepository,
} from '../modules/admin/admin-service.js';
import { hashPassword } from '../modules/auth/password.js';
import { HttpError } from '../modules/auth/rbac.js';
import type { EmployeeOrderStore } from '../modules/employee/routes.js';
import {
  DEFAULT_DEPARTMENTS,
  DEFAULT_ROLE_META,
  DEFAULT_VISITOR_POLICY,
  type AdminAccountWithHash,
  type AuditLogFilter,
  type DepartmentFilter,
  type VisitorPassFilter,
} from '../modules/platform/platform-repository.js';
import type {
  MonthlyReportRow,
  ReportQueryWindow,
  ReportRepository,
} from '../modules/report/export-service.js';
import type { TariffConfigRecord, TariffRepository } from '../modules/tariff/tariff-service.js';
import type {
  EmployeeRecord,
  WhitelistListFilter,
  WhitelistRepository,
} from '../modules/whitelist/whitelist-service.js';
import type {
  ChargerStateRecord,
  OrderRecord,
} from '../order/order-lifecycle.js';
import type { IotChargerSnapshot, OrderGuardianMeta, TongdaRuntimeStore } from './store-port.js';

export const DEFAULT_TONGDA_TARIFF_SLOTS: TariffSlot[] = [
  { code: 'PV', label: '光伏绿电优惠', start: '10:00', end: '16:00', priceFen: 50 },
  { code: 'GRID', label: '市电常规时段', start: '16:00', end: '10:00', priceFen: 90 },
];

interface ChargerRow extends ChargerStateRecord {
  chargerName: string;
  driverType: 'USR_MODBUS_MQTT' | 'DIRECT_4G_JSON';
  breakerSn: string;
  lastPowerW: number;
  lastVoltageV: number;
  lastCurrentA: number;
}

/**
 * 统一内存态运行时仓储（完整实现全部 6 个领域仓储契约）：
 * 用于本地零外部依赖联调、CI 与实验室 T1–T6 全链路仿真演练；
 * 生产环境可替换为同接口的 Drizzle MySQL 8.0 仓储实现。
 */
export class InMemoryTongdaStore implements TongdaRuntimeStore {
  readonly chargers = new Map<number, ChargerRow>();
  readonly employees = new Map<string, EmployeeRecord>();
  readonly tariffVersions: TariffConfigRecord[] = [];
  readonly orders = new Map<string, OrderRecord>();
  readonly orderGuardianMeta = new Map<string, OrderGuardianMeta>();
  readonly snapshots = new Map<string, RawMeterSnapshot[]>();
  readonly auditLogs: AdminAuditEntry[] = [];
  private readonly auditLogRecords: AuditLogDto[] = [];
  private readonly rolePermissions = new Map<string, RolePermissionDto>();
  private readonly adminAccounts = new Map<string, AdminAccountWithHash>();
  private visitorPolicy: VisitorPolicyDto = { ...DEFAULT_VISITOR_POLICY, allowedChargerCodes: [...DEFAULT_VISITOR_POLICY.allowedChargerCodes] };
  private readonly visitorPasses = new Map<string, VisitorPassDto>();
  private readonly departments = new Map<number, Omit<DepartmentDto, 'employeeCount'>>();

  private nextEmployeeId = 1;
  private nextAuditId = 1;
  private nextAdminAccountId = 1;
  private nextVisitorPassId = 1;
  private nextDepartmentId = 1;

  constructor(private readonly now: () => number = () => Date.now()) {
    this.initPlatformDefaults();
  }

  private initPlatformDefaults(): void {
    const nowIso = new Date(this.now()).toISOString();
    for (const meta of DEFAULT_ROLE_META) {
      this.rolePermissions.set(meta.roleCode, {
        roleCode: meta.roleCode,
        roleName: meta.roleName,
        description: meta.description,
        isSystem: true,
        permissions: [...(DEFAULT_ROLE_PERMISSIONS[meta.roleCode] ?? [])],
        updatedAt: nowIso,
      });
    }
    this.adminAccounts.set('admin', {
      id: this.nextAdminAccountId++,
      username: 'admin',
      displayName: '系统超级管理员',
      passwordHash: hashPassword('admin123'),
      role: 'SUPER_ADMIN',
      status: 'ACTIVE',
      isBuiltin: true,
      lastLoginAt: null,
      createdAt: nowIso,
    });
    for (const d of DEFAULT_DEPARTMENTS) {
      const id = this.nextDepartmentId++;
      this.departments.set(id, {
        id,
        deptCode: d.deptCode,
        deptName: d.deptName,
        leaderName: d.leaderName,
        phone: d.phone,
        sortOrder: d.sortOrder,
        status: 'ACTIVE',
        remark: d.remark,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
  }

  /** 预置通达集团 3 台装机 + 1 台冷备件、默认光伏分时电价与管理员/测试员工 */
  seedTongdaDefaults(nowMs: number = this.now()): this {
    const gatewaySn = 'USR-GW-TD01';
    const defaultChargers: ChargerRow[] = [
      {
        chargerId: 1,
        chargerCode: 'TD-AC01',
        chargerName: '车棚东侧 01 号桩',
        driverType: 'USR_MODBUS_MQTT',
        endpointSn: gatewaySn,
        modbusSlaveId: 1,
        breakerSn: 'BRK-TD-001',
        opStatus: 'IDLE',
        relayState: 'OPEN',
        lastTotalKwh: '100.000',
        lastPowerW: 0,
        lastVoltageV: 220,
        lastCurrentA: 0,
        currentOrderNo: null,
        lastSeenAtMs: nowMs,
      },
      {
        chargerId: 2,
        chargerCode: 'TD-AC02',
        chargerName: '车棚中部 02 号桩',
        driverType: 'USR_MODBUS_MQTT',
        endpointSn: gatewaySn,
        modbusSlaveId: 2,
        breakerSn: 'BRK-TD-002',
        opStatus: 'IDLE',
        relayState: 'OPEN',
        lastTotalKwh: '200.000',
        lastPowerW: 0,
        lastVoltageV: 220,
        lastCurrentA: 0,
        currentOrderNo: null,
        lastSeenAtMs: nowMs,
      },
      {
        chargerId: 3,
        chargerCode: 'TD-AC03',
        chargerName: '车棚西侧 03 号桩',
        driverType: 'USR_MODBUS_MQTT',
        endpointSn: gatewaySn,
        modbusSlaveId: 3,
        breakerSn: 'BRK-TD-003',
        opStatus: 'IDLE',
        relayState: 'OPEN',
        lastTotalKwh: '300.000',
        lastPowerW: 0,
        lastVoltageV: 220,
        lastCurrentA: 0,
        currentOrderNo: null,
        lastSeenAtMs: nowMs,
      },
      {
        chargerId: 4,
        chargerCode: 'TD-SPARE04',
        chargerName: '现场冷备断路器 04',
        driverType: 'USR_MODBUS_MQTT',
        endpointSn: gatewaySn,
        modbusSlaveId: 4,
        breakerSn: 'BRK-TD-004',
        opStatus: 'SPARE',
        relayState: 'OPEN',
        lastTotalKwh: '0.000',
        lastPowerW: 0,
        lastVoltageV: 220,
        lastCurrentA: 0,
        currentOrderNo: null,
        lastSeenAtMs: nowMs,
      },
    ];
    for (const c of defaultChargers) {
      this.chargers.set(c.chargerId, c);
    }

    if (this.tariffVersions.length === 0) {
      this.tariffVersions.push({
        versionNo: 1,
        defaultPrepayFen: DEFAULT_PREPAY_AMOUNT_FEN,
        timeSlots: DEFAULT_TONGDA_TARIFF_SLOTS,
        isActive: true,
        updatedBy: 1,
        effectiveFromMs: nowMs,
      });
    }
    return this;
  }

  /** 为本地演示环境注入管理员/财务/员工白名单、本月已结算订单、1 笔异常挂起单与 02 号桩实时充电遥测 */
  async seedDemoShowcase(nowMs: number = this.now()): Promise<this> {
    this.seedTongdaDefaults(nowMs);
    const admin = await this.upsert({
      empNo: 'TD999',
      empName: '李主管',
      phone: '13800000999',
      deptName: '行政部',
      plateNo: null,
      role: 'ADMIN',
      status: 'ACTIVE',
    });
    await this.upsert({
      empNo: 'TD888',
      empName: '王财务',
      phone: '13800000888',
      deptName: '财务部',
      plateNo: null,
      role: 'FINANCE',
      status: 'ACTIVE',
    });
    const emp1 = await this.upsert({
      empNo: 'TD001',
      empName: '张工',
      phone: '13800000001',
      deptName: '生产部',
      plateNo: '川AD12345',
      role: 'EMPLOYEE',
      status: 'ACTIVE',
    });
    const emp2 = await this.upsert({
      empNo: 'TD002',
      empName: '陈工',
      phone: '13800000002',
      deptName: '研发部',
      plateNo: '川AF66880',
      role: 'EMPLOYEE',
      status: 'ACTIVE',
    });
    await this.upsert({
      empNo: 'TD003',
      empName: '刘工',
      phone: '13800000003',
      deptName: '物流部',
      plateNo: '川AD88912',
      role: 'EMPLOYEE',
      status: 'ACTIVE',
    });

    // 模拟 02 号桩正在充电中（6.6 kW 光伏高峰绿电消纳）
    const c2 = this.chargers.get(2);
    if (c2) {
      c2.opStatus = 'CHARGING';
      c2.relayState = 'CLOSED';
      c2.lastPowerW = 6610;
      c2.lastVoltageV = 221.3;
      c2.lastCurrentA = 29.87;
      c2.lastTotalKwh = '204.250';
      c2.currentOrderNo = 'TD20261130DEMO02';
    }

    // 预置 2 笔本月已完成订单（含光伏/市电分段电量与原路退差）
    await this.saveOrder({
      orderNo: 'TD20261129093001',
      chargerId: 1,
      chargerCode: 'TD-AC01',
      endpointSn: 'USR-GW-TD01',
      modbusSlaveId: 1,
      employeeId: emp1.id,
      status: 'COMPLETED',
      prepayAmountFen: 3000,
      wxTransactionId: 'WX_DEMO_001',
      wxOutRefundNo: 'RF_TD20261129093001',
      wxRefundId: 'WX_RF_DEMO_001',
      tariffSlots: DEFAULT_TONGDA_TARIFF_SLOTS,
      startKwh: '88.000',
      endKwh: '100.000',
      bill: {
        totalKwh: '12.000',
        pvKwh: '9.000',
        gridKwh: '3.000',
        actualAmountFen: 720,
        refundAmountFen: 2280,
        slices: [
          { code: 'GRID', label: '市电常规时段', kwh: '3.000', priceFen: 90, feeFen: 270 },
          { code: 'PV', label: '光伏绿电优惠', kwh: '9.000', priceFen: 50, feeFen: 450 },
        ],
      },
      stopReason: 'USER_CLICK',
      settleIdempotencyKey: 'TD20261129093001:100.000',
      paidAtMs: nowMs - 24 * 3600_000,
      chargingStartedAtMs: nowMs - 24 * 3600_000 + 3000,
      endedAtMs: nowMs - 22 * 3600_000,
      settledAtMs: nowMs - 22 * 3600_000 + 2000,
    });

    await this.saveOrder({
      orderNo: 'TD20261129130002',
      chargerId: 3,
      chargerCode: 'TD-AC03',
      endpointSn: 'USR-GW-TD01',
      modbusSlaveId: 3,
      employeeId: emp2.id,
      status: 'COMPLETED',
      prepayAmountFen: 3000,
      wxTransactionId: 'WX_DEMO_002',
      wxOutRefundNo: 'RF_TD20261129130002',
      wxRefundId: 'WX_RF_DEMO_002',
      tariffSlots: DEFAULT_TONGDA_TARIFF_SLOTS,
      startKwh: '286.500',
      endKwh: '300.000',
      bill: {
        totalKwh: '13.500',
        pvKwh: '13.500',
        gridKwh: '0.000',
        actualAmountFen: 675,
        refundAmountFen: 2325,
        slices: [{ code: 'PV', label: '光伏绿电优惠', kwh: '13.500', priceFen: 50, feeFen: 675 }],
      },
      stopReason: 'LOW_POWER_15M',
      settleIdempotencyKey: 'TD20261129130002:300.000',
      paidAtMs: nowMs - 20 * 3600_000,
      chargingStartedAtMs: nowMs - 20 * 3600_000 + 2000,
      endedAtMs: nowMs - 18 * 3600_000,
      settledAtMs: nowMs - 18 * 3600_000 + 1500,
    });

    // 预置 1 笔断网挂起异常单（供演示后台「异常单核销」功能）
    await this.saveOrder({
      orderNo: 'TD20261130ABNORM01',
      chargerId: 1,
      chargerCode: 'TD-AC01',
      endpointSn: 'USR-GW-TD01',
      modbusSlaveId: 1,
      employeeId: admin.id,
      status: 'SETTLE_PENDING_SYNC',
      prepayAmountFen: 3000,
      wxTransactionId: 'WX_DEMO_ABN',
      wxOutRefundNo: null,
      wxRefundId: null,
      tariffSlots: DEFAULT_TONGDA_TARIFF_SLOTS,
      startKwh: '96.500',
      endKwh: null,
      bill: null,
      stopReason: 'USER_CLICK',
      settleIdempotencyKey: null,
      paidAtMs: nowMs - 3 * 3600_000,
      chargingStartedAtMs: nowMs - 3 * 3600_000 + 2000,
      endedAtMs: nowMs - 2 * 3600_000,
      settledAtMs: null,
    });

    // 预置 1 条外来访客临时通行码与演示操作日志
    if (this.visitorPasses.size === 0) {
      await this.createVisitorPass(
        {
          visitorName: '王经理',
          phone: '13900008866',
          companyName: '川渝光伏维保合作单位',
          plateNo: '川AD99201',
          allowedChargerCode: 'TD-AC03',
          validHours: 72,
          remark: '现场设备巡检临时充电授权',
        },
        'admin'
      );
    }
    if (this.auditLogRecords.length === 0) {
      await this.writeAuditLog({
        operatorId: 1,
        actionType: 'TARIFF_UPDATE',
        targetId: 'tariff_v1',
        beforeJson: null,
        afterJson: { versionNo: 1, pvPriceFen: 50, gridPriceFen: 90 },
        clientIp: '127.0.0.1',
      });
      await this.writeAuditLog({
        operatorId: 1,
        actionType: 'VISITOR_CONFIG',
        targetId: 'visitor_policy',
        beforeJson: null,
        afterJson: { enabled: true, pricingMode: 'SURCHARGE', surchargeFen: 40 },
        clientIp: '127.0.0.1',
      });
    }

    return this;
  }

  async getIotCharger(chargerId: number): Promise<IotChargerSnapshot | null> {
    const c = this.chargers.get(chargerId);
    return c ? { ...c } : null;
  }

  async findIotChargerByEndpointSlave(
    endpointSn: string,
    slaveId: number
  ): Promise<IotChargerSnapshot | null> {
    for (const c of this.chargers.values()) {
      if (c.endpointSn === endpointSn && c.modbusSlaveId === slaveId) return { ...c };
    }
    return null;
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
    const c = this.chargers.get(params.chargerId);
    if (!c) return;
    c.relayState = params.relayState;
    c.lastTotalKwh = params.totalKwh;
    c.lastPowerW = params.powerW;
    c.lastVoltageV = params.voltageV;
    c.lastCurrentA = params.currentA;
    c.lastSeenAtMs = params.seenAtMs;
    if (c.opStatus === 'OFFLINE' && c.currentOrderNo === null) {
      c.opStatus = 'IDLE';
    }
  }

  async appendSnapshot(orderNo: string, snapshot: RawMeterSnapshot): Promise<void> {
    const list = this.snapshots.get(orderNo) ?? [];
    list.push(snapshot);
    this.snapshots.set(orderNo, list);
  }

  async getGuardianMeta(orderNo: string): Promise<OrderGuardianMeta> {
    return this.orderGuardianMeta.get(orderNo) ?? { loadDetected: false, lowPowerSinceMs: null };
  }

  async setGuardianMeta(orderNo: string, meta: OrderGuardianMeta): Promise<void> {
    this.orderGuardianMeta.set(orderNo, meta);
  }

  async listChargingOrders(): Promise<OrderRecord[]> {
    return [...this.orders.values()].filter((o) => o.status === 'CHARGING');
  }

  async listPaidOpeningOrders(): Promise<OrderRecord[]> {
    return [...this.orders.values()].filter((o) => o.status === 'PAID_OPENING');
  }

  private toAdminChargerDto(c: ChargerRow): AdminChargerMonitorDto {
    const nowMs = this.now();
    const isOnline = c.lastSeenAtMs !== null && nowMs - c.lastSeenAtMs <= CHARGER_ONLINE_WINDOW_MS;
    return {
      id: c.chargerId,
      chargerCode: c.chargerCode,
      chargerName: c.chargerName,
      driverType: c.driverType,
      opStatus: c.opStatus === 'SPARE' ? 'SPARE' : isOnline ? c.opStatus : 'OFFLINE',
      relayState: c.relayState,
      lastTotalKwh: c.lastTotalKwh,
      lastPowerW: c.lastPowerW,
      lastVoltageV: c.lastVoltageV,
      lastCurrentA: c.lastCurrentA,
      currentOrderNo: c.currentOrderNo,
      lastSeenAt: c.lastSeenAtMs ? new Date(c.lastSeenAtMs).toISOString() : null,
      isOnline,
      endpointSn: c.endpointSn,
      modbusSlaveId: c.modbusSlaveId,
      breakerSn: c.breakerSn,
    };
  }

  // --- AdminRepository ---
  async listChargers(): Promise<AdminChargerMonitorDto[]> {
    return [...this.chargers.values()].map((c) => this.toAdminChargerDto(c));
  }

  async getCharger(chargerId: number): Promise<(AdminChargerMonitorDto & ChargerStateRecord) | null> {
    const c = this.chargers.get(chargerId);
    if (!c) return null;
    return {
      ...this.toAdminChargerDto(c),
      chargerId: c.chargerId,
      lastSeenAtMs: c.lastSeenAtMs,
    };
  }

  async writeAuditLog(entry: AdminAuditEntry): Promise<void> {
    this.auditLogs.push(entry);
    const adminAcc = [...this.adminAccounts.values()].find((a) => a.id === entry.operatorId);
    const emp = [...this.employees.values()].find((e) => e.id === entry.operatorId);
    this.auditLogRecords.unshift({
      id: this.nextAuditId++,
      operatorId: entry.operatorId,
      operatorName: emp?.empName ?? adminAcc?.displayName ?? `操作员#${entry.operatorId}`,
      operatorAccount: emp?.empNo ?? adminAcc?.username ?? String(entry.operatorId),
      actionType: entry.actionType,
      targetId: entry.targetId,
      beforeJson: entry.beforeJson,
      afterJson: entry.afterJson,
      clientIp: entry.clientIp,
      createdAt: new Date(this.now()).toISOString(),
    });
  }

  // --- WhitelistRepository ---
  async list(filter: WhitelistListFilter): Promise<EmployeeRecord[]> {
    const kw = filter.keyword?.trim().toLowerCase();
    return [...this.employees.values()].filter((e) => {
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
    return this.employees.get(empNo) ?? null;
  }

  async findByPhone(phone: string): Promise<EmployeeRecord | null> {
    for (const e of this.employees.values()) {
      if (e.phone === phone) return e;
    }
    return null;
  }

  async upsert(input: UpsertEmployeeRequest): Promise<EmployeeRecord> {
    const existing = this.employees.get(input.empNo);
    const rec: EmployeeRecord = {
      id: existing?.id ?? this.nextEmployeeId++,
      empNo: input.empNo,
      empName: input.empName,
      phone: input.phone,
      deptName: input.deptName ?? '',
      plateNo: input.plateNo ?? null,
      wxOpenid: existing?.wxOpenid ?? null,
      role: input.role ?? 'EMPLOYEE',
      status: input.status ?? 'ACTIVE',
    };
    this.employees.set(rec.empNo, rec);
    return rec;
  }

  async disable(empNo: string): Promise<boolean> {
    const existing = this.employees.get(empNo);
    if (!existing) return false;
    existing.status = 'DISABLED';
    return true;
  }

  async remove(empNo: string): Promise<EmployeeRecord | null> {
    const existing = this.employees.get(empNo);
    if (!existing) return null;
    const blockingStatuses = new Set(['PAID_OPENING', 'CHARGING', 'STOPPING', 'SETTLE_PENDING_SYNC', 'SETTLING']);
    for (const order of this.orders.values()) {
      if (order.employeeId === existing.id && blockingStatuses.has(order.status)) {
        throw new HttpError(409, `员工 ${existing.empName}（${empNo}）存在进行中或未结算订单 ${order.orderNo}，请先核销后再删除`);
      }
    }
    this.employees.delete(empNo);
    return { ...existing };
  }

  // --- TariffRepository ---
  async getActive(): Promise<TariffConfigRecord | null> {
    return this.tariffVersions.find((v) => v.isActive) ?? null;
  }

  async listVersions(): Promise<TariffConfigRecord[]> {
    return [...this.tariffVersions].sort((a, b) => b.versionNo - a.versionNo);
  }

  async saveNewVersion(record: TariffConfigRecord): Promise<TariffConfigRecord> {
    for (const v of this.tariffVersions) v.isActive = false;
    this.tariffVersions.push(record);
    return record;
  }

  // --- OrderLifecycleRepository & EmployeeOrderStore ---
  async getOrder(orderNo: string): Promise<OrderRecord | null> {
    const o = this.orders.get(orderNo);
    return o ? { ...o } : null;
  }

  async saveOrder(order: OrderRecord): Promise<void> {
    this.orders.set(order.orderNo, { ...order });
  }

  async createOrder(order: OrderRecord): Promise<void> {
    this.orders.set(order.orderNo, { ...order });
    this.orderGuardianMeta.set(order.orderNo, { loadDetected: false, lowPowerSinceMs: null });
  }

  async saveCharger(charger: ChargerStateRecord): Promise<void> {
    const existing = this.chargers.get(charger.chargerId);
    if (!existing) return;
    existing.opStatus = charger.opStatus;
    existing.relayState = charger.relayState;
    existing.lastTotalKwh = charger.lastTotalKwh;
    existing.currentOrderNo = charger.currentOrderNo;
    existing.lastSeenAtMs = charger.lastSeenAtMs;
  }

  async getOrderSnapshots(orderNo: string): Promise<RawMeterSnapshot[]> {
    return [...(this.snapshots.get(orderNo) ?? [])];
  }

  async findChargerByCode(chargerCode: string): Promise<AdminChargerMonitorDto | null> {
    for (const c of this.chargers.values()) {
      if (c.chargerCode === chargerCode) return this.toAdminChargerDto(c);
    }
    return null;
  }

  async listOrdersByEmployee(employeeId: number): Promise<OrderRecord[]> {
    return [...this.orders.values()]
      .filter((o) => o.employeeId === employeeId)
      .sort((a, b) => (b.paidAtMs ?? 0) - (a.paidAtMs ?? 0));
  }

  async listAbnormalOrders(): Promise<OrderRecord[]> {
    return [...this.orders.values()].filter(
      (o) => o.status === 'SETTLE_PENDING_SYNC' || o.status === 'STOPPING'
    );
  }

  async bindEmployeeOpenid(empNo: string, wxOpenid: string): Promise<EmployeeRecord> {
    const emp = this.employees.get(empNo);
    if (!emp) throw new Error(`未找到员工: ${empNo}`);
    emp.wxOpenid = wxOpenid;
    return { ...emp };
  }

  async findEmployeeById(employeeId: number): Promise<EmployeeRecord | null> {
    for (const e of this.employees.values()) {
      if (e.id === employeeId) return { ...e };
    }
    return null;
  }

  // --- ReportRepository ---
  async listMonthlyRows(window: ReportQueryWindow): Promise<MonthlyReportRow[]> {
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

    for (const order of this.orders.values()) {
      if (order.status !== 'COMPLETED' || order.settledAtMs === null) continue;
      if (order.settledAtMs < window.startMs || order.settledAtMs >= window.endMs) continue;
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
      acc.pvKwh = acc.pvKwh.plus(order.bill?.pvKwh ?? '0');
      acc.gridKwh = acc.gridKwh.plus(order.bill?.gridKwh ?? '0');
      acc.prepayTotalFen += order.prepayAmountFen;
      acc.actualTotalFen += order.bill?.actualAmountFen ?? 0;
      acc.refundTotalFen += order.bill?.refundAmountFen ?? 0;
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
    return [...this.rolePermissions.values()].map((r) => ({ ...r, permissions: [...r.permissions] }));
  }

  async getRolePermissions(roleCode: EmployeeRole): Promise<AdminPermission[]> {
    const found = this.rolePermissions.get(roleCode);
    if (found) return [...found.permissions];
    return [...(DEFAULT_ROLE_PERMISSIONS[roleCode] ?? [])];
  }

  async updateRolePermissions(
    roleCode: string,
    input: UpdateRolePermissionsRequest
  ): Promise<RolePermissionDto> {
    const existing = this.rolePermissions.get(roleCode);
    if (!existing) throw new HttpError(404, `未找到角色: ${roleCode}`);
    const perms = new Set<AdminPermission>(input.permissions);
    if (roleCode === 'SUPER_ADMIN') {
      perms.add('rbac:manage');
      perms.add('dashboard:view');
    }
    const updated: RolePermissionDto = {
      ...existing,
      roleName: input.roleName ?? existing.roleName,
      description: input.description ?? existing.description,
      permissions: [...perms],
      updatedAt: new Date(this.now()).toISOString(),
    };
    this.rolePermissions.set(roleCode, updated);
    return { ...updated, permissions: [...updated.permissions] };
  }

  async listAdminAccounts(): Promise<AdminAccountDto[]> {
    return [...this.adminAccounts.values()].map(({ passwordHash: _h, ...dto }) => ({ ...dto }));
  }

  async findAdminAccountByUsername(username: string): Promise<AdminAccountWithHash | null> {
    const found = this.adminAccounts.get(username);
    return found ? { ...found } : null;
  }

  async upsertAdminAccount(
    input: UpsertAdminAccountRequest,
    passwordHash?: string
  ): Promise<AdminAccountDto> {
    const existing = this.adminAccounts.get(input.username);
    const nowIso = new Date(this.now()).toISOString();
    if (existing) {
      if (existing.isBuiltin && input.status === 'DISABLED') {
        throw new HttpError(400, '内置超级管理员账号不可停用');
      }
      if (existing.isBuiltin && input.role !== 'SUPER_ADMIN') {
        throw new HttpError(400, '内置超级管理员角色不可降级');
      }
      const next: AdminAccountWithHash = {
        ...existing,
        displayName: input.displayName,
        role: input.role,
        status: input.status,
        passwordHash: passwordHash ?? existing.passwordHash,
      };
      this.adminAccounts.set(input.username, next);
      const { passwordHash: _h, ...dto } = next;
      return dto;
    }
    if (!passwordHash) {
      throw new HttpError(400, '新建后台账号必须设置初始密码');
    }
    const created: AdminAccountWithHash = {
      id: this.nextAdminAccountId++,
      username: input.username,
      displayName: input.displayName,
      passwordHash,
      role: input.role,
      status: input.status,
      isBuiltin: false,
      lastLoginAt: null,
      createdAt: nowIso,
    };
    this.adminAccounts.set(input.username, created);
    const { passwordHash: _h, ...dto } = created;
    return dto;
  }

  async touchAdminAccountLogin(username: string, nowMs: number): Promise<void> {
    const existing = this.adminAccounts.get(username);
    if (existing) {
      existing.lastLoginAt = new Date(nowMs).toISOString();
    }
  }

  async listAuditLogs(filter: AuditLogFilter = {}): Promise<AuditLogDto[]> {
    const kw = filter.keyword?.trim().toLowerCase();
    const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
    return this.auditLogRecords
      .filter((log) => {
        if (filter.actionType && log.actionType !== filter.actionType) return false;
        if (kw) {
          return (
            log.operatorName.toLowerCase().includes(kw) ||
            log.operatorAccount.toLowerCase().includes(kw) ||
            log.targetId.toLowerCase().includes(kw) ||
            JSON.stringify(log.afterJson ?? '').toLowerCase().includes(kw)
          );
        }
        return true;
      })
      .slice(0, limit);
  }

  async getVisitorPolicy(): Promise<VisitorPolicyDto> {
    return {
      ...this.visitorPolicy,
      allowedChargerCodes: [...this.visitorPolicy.allowedChargerCodes],
    };
  }

  async updateVisitorPolicy(policy: VisitorPolicyDto): Promise<VisitorPolicyDto> {
    this.visitorPolicy = {
      ...policy,
      allowedChargerCodes: [...policy.allowedChargerCodes],
    };
    return this.getVisitorPolicy();
  }

  async listVisitorPasses(filter: VisitorPassFilter = {}): Promise<VisitorPassDto[]> {
    const nowMs = this.now();
    const kw = filter.keyword?.trim().toLowerCase();
    return [...this.visitorPasses.values()]
      .map((p) => {
        const computedStatus =
          p.status === 'ACTIVE' && new Date(p.expiresAt).getTime() < nowMs ? 'EXPIRED' : p.status;
        return { ...p, status: computedStatus };
      })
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
      })
      .sort((a, b) => b.id - a.id);
  }

  async findVisitorPassByCode(passCode: string): Promise<VisitorPassDto | null> {
    const found = this.visitorPasses.get(passCode.trim().toUpperCase());
    if (!found) return null;
    const nowMs = this.now();
    const status = found.status === 'ACTIVE' && new Date(found.expiresAt).getTime() < nowMs ? 'EXPIRED' : found.status;
    return { ...found, status };
  }

  async createVisitorPass(input: CreateVisitorPassRequest, issuedBy: string): Promise<VisitorPassDto> {
    const nowMs = this.now();
    let code = '';
    for (let i = 0; i < 8; i++) {
      const rand = Math.floor(1000 + Math.random() * 9000);
      const candidate = `TDV${rand}`;
      if (!this.visitorPasses.has(candidate)) {
        code = candidate;
        break;
      }
    }
    if (!code) code = `TDV${String(nowMs).slice(-5)}`;
    const pass: VisitorPassDto = {
      id: this.nextVisitorPassId++,
      passCode: code,
      visitorName: input.visitorName,
      phone: input.phone,
      companyName: input.companyName ?? '',
      plateNo: input.plateNo ?? null,
      allowedChargerCode: input.allowedChargerCode || null,
      status: 'ACTIVE',
      expiresAt: new Date(nowMs + (input.validHours ?? 24) * 3600_000).toISOString(),
      issuedBy,
      remark: input.remark ?? '',
      createdAt: new Date(nowMs).toISOString(),
    };
    this.visitorPasses.set(code, pass);
    return { ...pass };
  }

  async revokeVisitorPass(passCode: string): Promise<VisitorPassDto> {
    const key = passCode.trim().toUpperCase();
    const found = this.visitorPasses.get(key);
    if (!found) throw new HttpError(404, `未找到访客通行码: ${passCode}`);
    found.status = 'REVOKED';
    return { ...found };
  }

  private countEmployeesByDept(deptName: string): number {
    let count = 0;
    for (const emp of this.employees.values()) {
      if (emp.deptName === deptName) count += 1;
    }
    return count;
  }

  async listDepartments(filter: DepartmentFilter = {}): Promise<DepartmentDto[]> {
    const kw = filter.keyword?.trim().toLowerCase();
    return [...this.departments.values()]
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
      .map((d) => ({ ...d, employeeCount: this.countEmployeesByDept(d.deptName) }))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  }

  async createDepartment(input: UpsertDepartmentRequest): Promise<DepartmentDto> {
    for (const d of this.departments.values()) {
      if (d.deptCode === input.deptCode) throw new HttpError(409, `部门编码已存在: ${input.deptCode}`);
      if (d.deptName === input.deptName) throw new HttpError(409, `部门名称已存在: ${input.deptName}`);
    }
    const nowIso = new Date(this.now()).toISOString();
    const id = this.nextDepartmentId++;
    const created: Omit<DepartmentDto, 'employeeCount'> = {
      id,
      deptCode: input.deptCode,
      deptName: input.deptName,
      leaderName: input.leaderName ?? '',
      phone: input.phone?.trim() || null,
      sortOrder: input.sortOrder ?? 10,
      status: input.status ?? 'ACTIVE',
      remark: input.remark ?? '',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.departments.set(id, created);
    return { ...created, employeeCount: this.countEmployeesByDept(created.deptName) };
  }

  async updateDepartment(id: number, input: UpsertDepartmentRequest): Promise<DepartmentDto> {
    const existing = this.departments.get(id);
    if (!existing) throw new HttpError(404, `未找到部门: ${id}`);
    for (const d of this.departments.values()) {
      if (d.id === id) continue;
      if (d.deptCode === input.deptCode) throw new HttpError(409, `部门编码已存在: ${input.deptCode}`);
      if (d.deptName === input.deptName) throw new HttpError(409, `部门名称已存在: ${input.deptName}`);
    }
    const oldName = existing.deptName;
    const nowIso = new Date(this.now()).toISOString();
    const next: Omit<DepartmentDto, 'employeeCount'> = {
      ...existing,
      deptCode: input.deptCode,
      deptName: input.deptName,
      leaderName: input.leaderName ?? '',
      phone: input.phone?.trim() || null,
      sortOrder: input.sortOrder ?? existing.sortOrder,
      status: input.status ?? existing.status,
      remark: input.remark ?? '',
      updatedAt: nowIso,
    };
    this.departments.set(id, next);
    if (oldName !== next.deptName) {
      for (const emp of this.employees.values()) {
        if (emp.deptName === oldName) emp.deptName = next.deptName;
      }
    }
    return { ...next, employeeCount: this.countEmployeesByDept(next.deptName) };
  }

  async deleteDepartment(id: number): Promise<void> {
    const existing = this.departments.get(id);
    if (!existing) throw new HttpError(404, `未找到部门: ${id}`);
    const empCount = this.countEmployeesByDept(existing.deptName);
    if (empCount > 0) {
      throw new HttpError(409, `部门「${existing.deptName}」下仍有 ${empCount} 名员工，请先转移员工或改为停用`);
    }
    this.departments.delete(id);
  }
}
