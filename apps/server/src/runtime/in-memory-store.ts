import { Decimal } from 'decimal.js';
import {
  CHARGER_ONLINE_WINDOW_MS,
  DEFAULT_PREPAY_AMOUNT_FEN,
  type TariffSlot,
  type UpsertEmployeeRequest,
} from '@tdcharge/shared';
import type { RawMeterSnapshot } from '../billing/time-slice-calculator.js';
import type {
  AdminAuditEntry,
  AdminChargerMonitorDto,
  AdminRepository,
} from '../modules/admin/admin-service.js';
import type { EmployeeOrderStore } from '../modules/employee/routes.js';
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

  private nextEmployeeId = 1;

  constructor(private readonly now: () => number = () => Date.now()) {}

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
}
