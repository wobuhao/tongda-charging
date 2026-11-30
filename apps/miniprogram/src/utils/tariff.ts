import { BUSINESS_TIMEZONE_OFFSET_MS, parseHhmmToMinutes, type TariffSlot } from '@tdcharge/shared';

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;

/** 业务时区下的当日分钟数 [0, 1439] */
export function minuteOfDay(nowMs: number, tzOffsetMs: number = BUSINESS_TIMEZONE_OFFSET_MS): number {
  const msInDay = (((nowMs + tzOffsetMs) % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY;
  return Math.floor(msInDay / MS_PER_MINUTE);
}

/** 查找当前时刻命中的电价档位（支持跨午夜时段） */
export function findCurrentSlot(
  timeSlots: TariffSlot[],
  nowMs: number = Date.now(),
  tzOffsetMs: number = BUSINESS_TIMEZONE_OFFSET_MS
): TariffSlot | null {
  const minute = minuteOfDay(nowMs, tzOffsetMs);
  for (const slot of timeSlots) {
    const start = parseHhmmToMinutes(slot.start);
    const end = parseHhmmToMinutes(slot.end);
    if (start === end) return slot;
    if (start < end) {
      if (minute >= start && minute < end) return slot;
    } else if (minute >= start || minute < end) {
      return slot;
    }
  }
  return null;
}

/** 当前是否处于光伏绿电优惠档（档位编码 PV） */
export function isPvSlot(slot: TariffSlot | null): boolean {
  return slot?.code === 'PV';
}

/** 档位展示文本 */
export function slotRangeText(slot: TariffSlot): string {
  return `${slot.start} - ${slot.end}`;
}
