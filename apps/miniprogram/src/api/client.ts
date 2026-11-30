import {
  DEFAULT_PREPAY_AMOUNT_FEN,
  type ChargerSummaryDto,
  type EmployeeBindRequest,
  type OrderDetailDto,
  type OrderStatus,
  type RelayState,
  type StopReason,
  type TariffSlot,
} from '@tdcharge/shared';

/** 网关地址（生产/联调由构建环境注入，此处给出默认值便于本地跑通） */
export const API_BASE_URL = 'https://api.tdcharge.example.com/api/v1';

/** 拼接完整请求地址（报表下载等直链场景使用） */
export function apiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

/** 登录态存储键 */
export const TOKEN_STORAGE_KEY = 'tdcharge.token';
const PROFILE_STORAGE_KEY = 'tdcharge.profile';

// ---------------------------------------------------------------------------
// 宿主能力桥接：统一从 globalThis.uni 取用，避免与 @dcloudio/types 的全局声明冲突
// ---------------------------------------------------------------------------

interface UniRequestResult<T> {
  statusCode: number;
  data: T;
}

export interface UniBridge {
  request(options: {
    url: string;
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    data?: unknown;
    header?: Record<string, string>;
    timeout?: number;
    success?: (res: UniRequestResult<unknown>) => void;
    fail?: (err: { errMsg?: string }) => void;
  }): void;
  getStorageSync(key: string): unknown;
  setStorageSync(key: string, value: unknown): void;
  removeStorageSync(key: string): void;
  redirectTo(options: { url: string }): void;
  navigateTo(options: { url: string }): void;
  switchTab(options: { url: string }): void;
  showToast(options: { title: string; icon?: 'success' | 'error' | 'loading' | 'none'; duration?: number }): void;
  scanCode(options: {
    success: (res: { result: string }) => void;
    fail?: (err: unknown) => void;
  }): void;
  login(options: {
    success: (res: { code: string }) => void;
    fail?: (err: unknown) => void;
  }): void;
  requestPayment(options: {
    provider: 'wxpay';
    timeStamp: string;
    nonceStr: string;
    package: string;
    signType: 'RSA' | 'MD5' | 'HMAC-SHA256';
    paySign: string;
    success?: () => void;
    fail?: (err: { errMsg?: string }) => void;
  }): void;
  downloadFile(options: {
    url: string;
    header?: Record<string, string>;
    success?: (res: { statusCode: number; tempFilePath: string }) => void;
    fail?: (err: { errMsg?: string }) => void;
  }): void;
  openDocument(options: {
    filePath: string;
    fileType?: 'xlsx' | 'csv' | 'pdf';
    showMenu?: boolean;
    success?: () => void;
    fail?: (err: { errMsg?: string }) => void;
  }): void;
  showActionSheet(options: {
    itemList: string[];
    success: (res: { tapIndex: number }) => void;
    fail?: (err: unknown) => void;
  }): void;
  setClipboardData(options: { data: string; success?: () => void }): void;
  showModal(options: {
    title?: string;
    content: string;
    showCancel?: boolean;
    confirmText?: string;
    cancelText?: string;
    confirmColor?: string;
    success?: (res: { confirm: boolean; cancel: boolean }) => void;
    fail?: (err: unknown) => void;
  }): void;
  chooseMessageFile(options: {
    count?: number;
    type?: 'all' | 'file';
    extension?: string[];
    success: (res: { tempFiles: { name: string; path: string }[] }) => void;
    fail?: (err: unknown) => void;
  }): void;
  getFileSystemManager(): {
    readFile(options: {
      filePath: string;
      encoding: 'utf-8' | 'base64';
      success: (res: { data: string }) => void;
      fail?: (err: { errMsg?: string }) => void;
    }): void;
  };
}

export function uniBridge(): UniBridge {
  return (globalThis as unknown as { uni: UniBridge }).uni;
}

// ---------------------------------------------------------------------------
// 传输层
// ---------------------------------------------------------------------------

export interface ApiErrorBody {
  code: number;
  message: string;
}

export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: number,
    message: string
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** 无员工白名单记录：需引导用户联系管理员 */
  get isNotWhitelisted(): boolean {
    return this.statusCode === 403 || this.statusCode === 404;
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  data?: unknown;
  auth?: boolean;
  timeoutMs?: number;
}

export function getToken(): string | null {
  const raw = uniBridge().getStorageSync(TOKEN_STORAGE_KEY);
  return typeof raw === 'string' && raw.length > 0 ? raw : null;
}

export function setToken(token: string | null): void {
  if (token) uniBridge().setStorageSync(TOKEN_STORAGE_KEY, token);
  else uniBridge().removeStorageSync(TOKEN_STORAGE_KEY);
}

function redirectToBind(): void {
  uniBridge().redirectTo({ url: '/pages/bind/index' });
}

export function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const token = getToken();
  const header: Record<string, string> = { 'content-type': 'application/json' };
  if (options.auth !== false && token) header.Authorization = `Bearer ${token}`;

  return new Promise<T>((resolve, reject) => {
    uniBridge().request({
      url: `${API_BASE_URL}${path}`,
      method: options.method ?? 'GET',
      data: options.data,
      header,
      timeout: options.timeoutMs ?? 15_000,
      success: (res) => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data as T);
          return;
        }
        const body = (res.data ?? {}) as Partial<ApiErrorBody>;
        if (res.statusCode === 401) {
          setToken(null);
          redirectToBind();
        }
        reject(new ApiError(res.statusCode, body.code ?? res.statusCode, body.message ?? '请求失败，请稍后重试'));
      },
      fail: (err) => {
        reject(new ApiError(0, 0, err.errMsg ?? '网络异常，请检查网络后重试'));
      },
    });
  });
}

// ---------------------------------------------------------------------------
// 业务接口
// ---------------------------------------------------------------------------

export interface EmployeeProfile {
  empNo: string;
  empName: string;
  deptName: string;
  phone: string | null;
  plateNo: string | null;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'FINANCE' | 'OPERATOR' | 'EMPLOYEE' | 'VISITOR';
}

export interface BindResult {
  token: string;
  profile: EmployeeProfile;
}

export function cacheProfile(profile: EmployeeProfile | null): void {
  if (profile) uniBridge().setStorageSync(PROFILE_STORAGE_KEY, profile);
  else uniBridge().removeStorageSync(PROFILE_STORAGE_KEY);
}

export function loadCachedProfile(): EmployeeProfile | null {
  const raw = uniBridge().getStorageSync(PROFILE_STORAGE_KEY);
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<EmployeeProfile>;
  return typeof candidate.empNo === 'string' && typeof candidate.empName === 'string'
    ? (candidate as EmployeeProfile)
    : null;
}

/** 工号 + 姓名白名单绑定（wxCode 由 uni.login 换取） */
export function bindEmployee(payload: EmployeeBindRequest): Promise<BindResult> {
  return request<BindResult>('/employee/bind', { method: 'POST', data: payload, auth: false });
}

/** 当前生效光伏分时电价版本 */
export interface TariffSnapshotDto {
  versionNo: number;
  defaultPrepayFen: number;
  timeSlots: TariffSlot[];
}

/** 扫码桩详情：桩状态 + 生效电价 + 默认预付金额 */
export interface ChargerDetailDto {
  charger: ChargerSummaryDto;
  tariff: TariffSnapshotDto;
  prepayDefaultFen: number;
  prepayOptionsFen: number[];
}

export function fetchChargerByCode(chargerCode: string): Promise<ChargerDetailDto> {
  return request<ChargerDetailDto>(`/chargers/${encodeURIComponent(chargerCode)}`);
}

export interface WechatPayParams {
  timeStamp: string;
  nonceStr: string;
  package: string;
  signType: 'RSA' | 'MD5' | 'HMAC-SHA256';
  paySign: string;
}

export interface CreateOrderResult {
  orderNo: string;
  prepayAmountFen: number;
  payParams: WechatPayParams;
  /** 微信 JSAPI 下单时间（毫秒），用于 15 秒合闸倒计时对齐 */
  createdAtMs: number;
}

export function createChargingOrder(input: {
  chargerCode: string;
  prepayAmountFen?: number;
}): Promise<CreateOrderResult> {
  return request<CreateOrderResult>('/orders', {
    method: 'POST',
    data: {
      chargerCode: input.chargerCode,
      prepayAmountFen: input.prepayAmountFen ?? DEFAULT_PREPAY_AMOUNT_FEN,
    },
  });
}

/** 充电中实时看板（5 秒轮询一次） */
export interface ChargingStatusDto {
  orderNo: string;
  status: OrderStatus;
  relayState: RelayState;
  powerW: number;
  /** 已充度数（kWh，0.001 精度字符串） */
  chargedKwh: string;
  durationSec: number;
  estimatedFeeFen: number;
  currentSlotCode: string;
  /** 是否已进入需要退差/退款流程 */
  refunding: boolean;
  message: string;
}

export function fetchChargingStatus(orderNo: string): Promise<ChargingStatusDto> {
  return request<ChargingStatusDto>(`/orders/${encodeURIComponent(orderNo)}/live`);
}

export function requestStopCharging(orderNo: string): Promise<{ accepted: boolean }> {
  return request<{ accepted: boolean }>(`/orders/${encodeURIComponent(orderNo)}/stop`, { method: 'POST' });
}

export type RefundStatus = 'NONE' | 'PENDING' | 'PROCESSING' | 'SUCCESS' | 'FAILED';

/** 账单详情：复用共享 OrderDetailDto，补充微信原路退差状态 */
export interface MobileOrderDetailDto extends OrderDetailDto {
  refundStatus: RefundStatus;
}

export function fetchOrderDetail(orderNo: string): Promise<MobileOrderDetailDto> {
  return request<MobileOrderDetailDto>(`/orders/${encodeURIComponent(orderNo)}`);
}

export interface OrderListItemDto {
  orderNo: string;
  chargerCode: string;
  chargerName: string;
  status: OrderStatus;
  stopReason: StopReason | null;
  totalKwh: string;
  pvKwh: string;
  actualAmountFen: number;
  refundAmountFen: number;
  chargingStartedAt: string | null;
  endedAt: string | null;
  refundStatus: RefundStatus;
}

export function fetchMyOrders(): Promise<{ items: OrderListItemDto[] }> {
  return request<{ items: OrderListItemDto[] }>('/orders/mine');
}

/** 从扫码结果解析 chargerCode（兼容纯 code、URL 及带 query 的二维码） */
export function parseChargerCodeFromScan(scanResult: string): string | null {
  const text = scanResult.trim();
  if (text === '') return null;
  const matched = /[?&]code=([A-Za-z0-9_-]{1,32})/.exec(text);
  if (matched?.[1]) return matched[1];
  const plain = /^[A-Za-z0-9_-]{1,32}$/.exec(text);
  return plain ? text : null;
}
