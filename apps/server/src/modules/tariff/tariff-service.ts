import { validateTariffSlotsCoverage, type TariffSlot, type UpdateTariffRequest } from '@tdcharge/shared';
import { HttpError } from '../auth/rbac.js';

export interface TariffConfigRecord {
  versionNo: number;
  defaultPrepayFen: number;
  timeSlots: TariffSlot[];
  isActive: boolean;
  updatedBy: number;
  effectiveFromMs: number;
}

export interface TariffRepository {
  getActive(): Promise<TariffConfigRecord | null>;
  listVersions(): Promise<TariffConfigRecord[]>;
  saveNewVersion(record: TariffConfigRecord): Promise<TariffConfigRecord>;
}

/**
 * 光伏分时电价配置服务。
 * 更新必须通过 `validateTariffSlotsCoverage` 强制校验全天 1440 分钟无空洞、无重叠，
 * 校验通过后以「递增 versionNo + 新增版本行」的方式版本化落库，保证历史订单电价快照可追溯。
 */
export class TariffService {
  constructor(private readonly repo: TariffRepository) {}

  getActive(): Promise<TariffConfigRecord | null> {
    return this.repo.getActive();
  }

  listVersions(): Promise<TariffConfigRecord[]> {
    return this.repo.listVersions();
  }

  async updateVersion(
    request: UpdateTariffRequest,
    operatorId: number,
    nowMs: number = Date.now()
  ): Promise<TariffConfigRecord> {
    const coverage = validateTariffSlotsCoverage(request.timeSlots);
    if (!coverage.ok) {
      throw new HttpError(400, `分时电价时段未覆盖全天 24 小时: ${coverage.error ?? '未知错误'}`);
    }
    const current = await this.repo.getActive();
    return this.repo.saveNewVersion({
      versionNo: (current?.versionNo ?? 0) + 1,
      defaultPrepayFen: request.defaultPrepayFen,
      timeSlots: request.timeSlots,
      isActive: true,
      updatedBy: operatorId,
      effectiveFromMs: nowMs,
    });
  }
}
