import { BUSINESS_TIMEZONE_OFFSET_MS } from '@tdcharge/shared';

/** 分 → 元（整数分安全格式化，避免浮点误差） */
export function fenToYuan(fen: number): string {
  const rounded = Math.round(Number.isFinite(fen) ? fen : 0);
  const sign = rounded < 0 ? '-' : '';
  const abs = Math.abs(rounded);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** 分 → 带单位文本 */
export function yuanText(fen: number): string {
  return `¥${fenToYuan(fen)}`;
}

/** 电量文本（服务端已按 0.001 kWh 精度输出字符串） */
export function kwhText(kwh: string): string {
  return `${kwh} kWh`;
}

/** 秒 → 时长文本（不足 1 小时显示 mm:ss，否则 h:mm:ss） */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** ISO 时间 → 业务时区（UTC+8）yyyy-MM-dd HH:mm */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return '—';
  const local = new Date(ms + BUSINESS_TIMEZONE_OFFSET_MS);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())} ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
}

/** 功率文本 */
export function powerText(watt: number): string {
  if (watt >= 1000) return `${(watt / 1000).toFixed(2)} kW`;
  return `${Math.max(0, Math.round(watt))} W`;
}
