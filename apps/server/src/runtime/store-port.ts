import type { DriverType, RelayState } from '@tdcharge/shared';
import type { RawMeterSnapshot } from '../billing/time-slice-calculator.js';
import type { AdminChargerMonitorDto, AdminRepository } from '../modules/admin/admin-service.js';
import type { EmployeeOrderStore } from '../modules/employee/routes.js';
import type { PlatformRepository } from '../modules/platform/platform-repository.js';
import type { ReportRepository } from '../modules/report/export-service.js';
import type { TariffRepository } from '../modules/tariff/tariff-service.js';
import type { WhitelistRepository } from '../modules/whitelist/whitelist-service.js';
import type {
  ChargerStateRecord,
  OrderLifecycleRepository,
  OrderRecord,
} from '../order/order-lifecycle.js';

export interface IotChargerSnapshot extends ChargerStateRecord {
  driverType: DriverType;
  lastPowerW: number;
  lastVoltageV: number;
  lastCurrentA: number;
}

export interface OrderGuardianMeta {
  loadDetected: boolean;
  lowPowerSinceMs: number | null;
}

/** 统一运行时存储端口（由 InMemoryTongdaStore 与 DrizzleMysqlTongdaStore 共同实现） */
export interface TongdaRuntimeStore
  extends Omit<AdminRepository, 'getCharger'>,
    WhitelistRepository,
    TariffRepository,
    ReportRepository,
    PlatformRepository,
    Omit<OrderLifecycleRepository, 'getCharger'>,
    EmployeeOrderStore {
  getCharger(chargerId: number): Promise<(AdminChargerMonitorDto & ChargerStateRecord) | null>;
  getIotCharger(chargerId: number): Promise<IotChargerSnapshot | null>;
  findIotChargerByEndpointSlave(
    endpointSn: string,
    slaveId: number
  ): Promise<IotChargerSnapshot | null>;
  updateChargerTelemetry(params: {
    chargerId: number;
    relayState: Extract<RelayState, 'OPEN' | 'CLOSED'>;
    totalKwh: string;
    powerW: number;
    voltageV: number;
    currentA: number;
    seenAtMs: number;
  }): Promise<void>;
  appendSnapshot(orderNo: string, snapshot: RawMeterSnapshot): Promise<void>;
  getGuardianMeta(orderNo: string): Promise<OrderGuardianMeta>;
  setGuardianMeta(orderNo: string, meta: OrderGuardianMeta): Promise<void>;
  listChargingOrders(): Promise<OrderRecord[]>;
  listPaidOpeningOrders(): Promise<OrderRecord[]>;
}
