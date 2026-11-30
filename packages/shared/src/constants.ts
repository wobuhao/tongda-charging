/** 满充/拔枪判定低功率阈值（W） */
export const LOW_POWER_THRESHOLD_W = 50;

/** 连续低功率触发自动断电的时长阈值（15 分钟） */
export const LOW_POWER_DURATION_MS = 15 * 60 * 1000;

/** 守护服务巡检周期（30 秒） */
export const GUARDIAN_TICK_INTERVAL_MS = 30 * 1000;

/** 合闸后冷启动插枪握手保护窗口（120 秒） */
export const COLD_START_GRACE_MS = 120 * 1000;

/** 遥测陈旧离线保护阈值（90 秒，断网期间严禁误判低功率） */
export const TELEMETRY_STALE_MS = 90 * 1000;

/** 扫码下单前设备在线心跳最大允许间隔（30 秒） */
export const CHARGER_ONLINE_WINDOW_MS = 30 * 1000;

/** 支付成功后等待断路器合闸确认的超时阈值（15 秒，超时自动全额退款） */
export const RELAY_OPEN_TIMEOUT_MS = 15 * 1000;

/** 停止充电后等待稳态表底回传的超时阈值（8 秒，超时转入 SETTLE_PENDING_SYNC） */
export const RELAY_STOP_SETTLE_WAIT_MS = 8 * 1000;

/** 未支付订单自动关闭时限（5 分钟） */
export const ORDER_PAY_EXPIRE_MS = 5 * 60 * 1000;

/** 默认单次微信预付充电金（分，默认 3000 = ¥30.00） */
export const DEFAULT_PREPAY_AMOUNT_FEN = 3000;

/** 业务时区偏移：中国标准时间 UTC+8（毫秒） */
export const BUSINESS_TIMEZONE_OFFSET_MS = 8 * 60 * 60 * 1000;
