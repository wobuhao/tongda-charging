import { describe, expect, it } from 'vitest';
import { evaluateLowPowerGuardian } from './low-power-guardian.js';

describe('evaluateLowPowerGuardian', () => {
  const t0 = 1_700_000_000_000;

  it('skips evaluation when telemetry is stale (>90s offline)', () => {
    const res = evaluateLowPowerGuardian(
      {
        orderNo: 'TD001',
        chargingStartedAtMs: t0,
        loadDetected: true,
        lowPowerSinceMs: t0 + 1000,
        chargerLastSeenAtMs: t0 + 10_000,
        chargerLastPowerW: 0,
      },
      t0 + 120_000
    );
    expect(res.action).toBe('SKIP_STALE_TELEMETRY');
  });

  it('holds during 120s cold-start grace window before first load is detected', () => {
    const res = evaluateLowPowerGuardian(
      {
        orderNo: 'TD002',
        chargingStartedAtMs: t0,
        loadDetected: false,
        lowPowerSinceMs: null,
        chargerLastSeenAtMs: t0 + 60_000,
        chargerLastPowerW: 5,
      },
      t0 + 65_000
    );
    expect(res.action).toBe('HOLD_COLD_START_GRACE');
  });

  it('flips loadDetected and resets timer when power >= 50W', () => {
    const res = evaluateLowPowerGuardian(
      {
        orderNo: 'TD003',
        chargingStartedAtMs: t0,
        loadDetected: false,
        lowPowerSinceMs: t0 + 130_000,
        chargerLastSeenAtMs: t0 + 140_000,
        chargerLastPowerW: 6800,
      },
      t0 + 145_000
    );
    expect(res).toEqual({
      action: 'UPDATE_LOAD_STATE',
      loadDetected: true,
      lowPowerSinceMs: null,
    });
  });

  it('starts timer immediately after unplug once loadDetected is true, and triggers stop at 15 min (T4)', () => {
    const startLow = evaluateLowPowerGuardian(
      {
        orderNo: 'TD004',
        chargingStartedAtMs: t0,
        loadDetected: true,
        lowPowerSinceMs: null,
        chargerLastSeenAtMs: t0 + 40_000,
        chargerLastPowerW: 0,
      },
      t0 + 45_000
    );
    expect(startLow).toEqual({
      action: 'UPDATE_LOAD_STATE',
      loadDetected: true,
      lowPowerSinceMs: t0 + 45_000,
    });

    const stopNow = evaluateLowPowerGuardian(
      {
        orderNo: 'TD004',
        chargingStartedAtMs: t0,
        loadDetected: true,
        lowPowerSinceMs: t0 + 45_000,
        chargerLastSeenAtMs: t0 + 45_000 + 15 * 60_000 - 5_000,
        chargerLastPowerW: 12,
      },
      t0 + 45_000 + 15 * 60_000
    );
    expect(stopNow.action).toBe('TRIGGER_AUTO_STOP');
  });
});
