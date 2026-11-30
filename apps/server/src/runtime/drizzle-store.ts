import { Decimal } from 'decimal.js';
import { and, desc, eq, gte, inArray, lt } from 'drizzle-orm';
import {
  CHARGER_ONLINE_WINDOW_MS,
  DEFAULT_PREPAY_AMOUNT_FEN,
  type ChargerOpStatus,
  type DriverType,
  type EmployeeRole,
  type EmployeeStatus,
  type OrderStatus,
  type RelayState,
  type StopReason,
  type UpsertEmployeeRequest,
} from '@tdcharge/shared';
import { matchTariffSlot, type RawMeterSnapshot } from '../billing/time-slice-calculator.js';
import type { TongdaMysqlDb } from '../db/client.js';
import {
  chargers,
  chargingOrders,
  employees,
  meterMinuteSnapshots,
  systemAuditLogs,
  tariffConfigs,
} from '../db/schema.js';
import type { AdminAuditEntry, AdminChargerMonitorDto } from '../modules/admin/admin-service.js';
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

  /** 若空库则初始化通达集团 3+1 台桩台账与首版光伏分时电价 */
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
}
