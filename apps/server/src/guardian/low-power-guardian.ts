import {
  COLD_START_GRACE_MS,
  LOW_POWER_DURATION_MS,
  LOW_POWER_THRESHOLD_W,
  TELEMETRY_STALE_MS,
} from '@tdcharge/shared';

export interface GuardianOrderInput {
  orderNo: string;
  chargingStartedAtMs: number;
  loadDetected: boolean;
  lowPowerSinceMs: number | null;
  chargerLastSeenAtMs: number | null;
  chargerLastPowerW: number;
}

export type GuardianDecision =
  | { action: 'SKIP_STALE_TELEMETRY' }
  | { action: 'UPDATE_LOAD_STATE'; loadDetected: boolean; lowPowerSinceMs: number | null }
  | { action: 'HOLD_COLD_START_GRACE' }
  | { action: 'WAIT_LOW_POWER_TIMER'; elapsedMs: number }
  | { action: 'TRIGGER_AUTO_STOP'; reason: 'LOW_POWER_15M'; elapsedMs: number }
  | { action: 'NOOP' };

/**
 * 纯函数判定逻辑：<50W 持续 15 分钟自动满充/拔枪断电守护。
 * 包含三重防护：
 * 1. 90s 断网遥测陈旧保护（不将断网误判为 0W）；
 * 2. 120s 合闸冷启动插枪握手窗口（首次带载后自动失效）；
 * 3. 功率回升 >= 50W 立即清零低功率计时起点。
 */
export function evaluateLowPowerGuardian(
  input: GuardianOrderInput,
  nowMs: number = Date.now()
): GuardianDecision {
  // 1. 网关断网陈旧保护
  if (input.chargerLastSeenAtMs === null || nowMs - input.chargerLastSeenAtMs > TELEMETRY_STALE_MS) {
    return { action: 'SKIP_STALE_TELEMETRY' };
  }

  // 2. 功率正常（>= 50W）：标记已带载并清空低功率计时起点
  if (input.chargerLastPowerW >= LOW_POWER_THRESHOLD_W) {
    if (!input.loadDetected || input.lowPowerSinceMs !== null) {
      return { action: 'UPDATE_LOAD_STATE', loadDetected: true, lowPowerSinceMs: null };
    }
    return { action: 'NOOP' };
  }

  // 3. 当前功率 < 50W：尚未带载且处于 120s 冷启动保护期内，跳过计时
  const elapsedSinceStartMs = nowMs - input.chargingStartedAtMs;
  if (!input.loadDetected && elapsedSinceStartMs < COLD_START_GRACE_MS) {
    return { action: 'HOLD_COLD_START_GRACE' };
  }

  // 4. 首次记录跌破 50W 的起始时间
  if (input.lowPowerSinceMs === null) {
    return {
      action: 'UPDATE_LOAD_STATE',
      loadDetected: input.loadDetected,
      lowPowerSinceMs: nowMs,
    };
  }

  // 5. 持续低于 50W 满 15 分钟 -> 自动触发分闸结算
  const lowPowerElapsedMs = nowMs - input.lowPowerSinceMs;
  if (lowPowerElapsedMs >= LOW_POWER_DURATION_MS) {
    return { action: 'TRIGGER_AUTO_STOP', reason: 'LOW_POWER_15M', elapsedMs: lowPowerElapsedMs };
  }

  return { action: 'WAIT_LOW_POWER_TIMER', elapsedMs: lowPowerElapsedMs };
}
