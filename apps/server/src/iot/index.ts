import type { DriverType, IBreakerDriver } from '@tdcharge/shared';
import { Direct4gJsonDriver } from './direct-4g-driver.js';
import { UsrDr512ModbusDriver, type ModbusRegisterMap } from './usr-dr512-driver.js';

export * from './usr-dr512-driver.js';
export * from './direct-4g-driver.js';

/**
 * 驱动工厂：按 `chargers.driver_type` 无感分发到方案 A / 方案 B 驱动实例。
 * 上层计费与状态机只依赖 `IBreakerDriver` 抽象，切换硬件方案零返工。
 */
export class DriverRegistry {
  private readonly drivers = new Map<DriverType, IBreakerDriver>();

  register(driver: IBreakerDriver): this {
    this.drivers.set(driver.driverType, driver);
    return this;
  }

  has(driverType: DriverType): boolean {
    return this.drivers.has(driverType);
  }

  list(): DriverType[] {
    return [...this.drivers.keys()];
  }

  resolve(driverType: DriverType): IBreakerDriver {
    const driver = this.drivers.get(driverType);
    if (!driver) {
      throw new Error(`未注册的断路器驱动类型: ${driverType}`);
    }
    return driver;
  }

  /** 注册默认双模驱动（方案 A 启用、方案 B 预留） */
  static withDefaults(options: { registerMap?: ModbusRegisterMap } = {}): DriverRegistry {
    return new DriverRegistry()
      .register(new UsrDr512ModbusDriver({ registerMap: options.registerMap }))
      .register(new Direct4gJsonDriver());
  }
}
