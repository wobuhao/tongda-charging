import type { AuditActionType, ChargerSummaryDto } from '@tdcharge/shared';
import { HttpError } from '../auth/rbac.js';
import type { SwitchCommandDispatcher } from '../../order/order-lifecycle.js';

/** 管理端设备监控行：在共享 DTO 基础上补充应急拉合闸所需的通信寻址字段 */
export interface AdminChargerMonitorDto extends ChargerSummaryDto {
  endpointSn: string;
  modbusSlaveId: number;
  breakerSn: string;
}

export interface AdminAuditEntry {
  operatorId: number;
  actionType: AuditActionType;
  targetId: string;
  beforeJson: unknown;
  afterJson: unknown;
  clientIp: string | null;
}

export interface AdminRepository {
  listChargers(): Promise<AdminChargerMonitorDto[]>;
  getCharger(chargerId: number): Promise<AdminChargerMonitorDto | null>;
  /** 强制写入 system_audit_logs，任何应急操作都必须留痕 */
  writeAuditLog(entry: AdminAuditEntry): Promise<void>;
}

export interface EmergencySwitchInput {
  chargerId: number;
  action: 'RELAY_CLOSE' | 'RELAY_OPEN';
  reason: string;
  operatorId: number;
  clientIp: string | null;
  nowMs?: number;
}

export interface EmergencySwitchResult {
  cmdId: string;
  chargerId: number;
  action: 'RELAY_CLOSE' | 'RELAY_OPEN';
  reason: string;
}

/** 管理后台设备监控与应急拉合闸服务（二次确认由路由层校验，服务层只负责执行与留痕） */
export class AdminService {
  constructor(
    private readonly repo: AdminRepository,
    private readonly switchDispatcher: SwitchCommandDispatcher
  ) {}

  listChargers(): Promise<AdminChargerMonitorDto[]> {
    return this.repo.listChargers();
  }

  async emergencySwitch(input: EmergencySwitchInput): Promise<EmergencySwitchResult> {
    const charger = await this.repo.getCharger(input.chargerId);
    if (!charger) throw new HttpError(404, `未找到充电桩: ${input.chargerId}`);

    const { cmdId } = await this.switchDispatcher.sendSwitch({
      chargerId: charger.id,
      endpointSn: charger.endpointSn,
      modbusSlaveId: charger.modbusSlaveId,
      action: input.action,
      orderNo: charger.currentOrderNo,
      triggerBy: 'ADMIN_MANUAL',
    });

    await this.repo.writeAuditLog({
      operatorId: input.operatorId,
      actionType: 'EMERGENCY_SWITCH',
      targetId: String(charger.id),
      beforeJson: { relayState: charger.relayState, opStatus: charger.opStatus },
      afterJson: { action: input.action, reason: input.reason, cmdId, at: input.nowMs ?? Date.now() },
      clientIp: input.clientIp,
    });

    return { cmdId, chargerId: charger.id, action: input.action, reason: input.reason };
  }
}
