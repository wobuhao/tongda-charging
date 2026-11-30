<template>
  <view class="charger">
    <view class="charger__scanbar">
      <view class="charger__code">
        <text class="charger__code-label">充电桩</text>
        <text class="charger__code-value">{{ code || '未选择' }}</text>
      </view>
      <view class="charger__scan-btn" @tap="scan">扫码</view>
    </view>

    <view v-if="!code" class="td-card empty">
      <view class="empty__title">请扫描充电桩上的二维码</view>
      <view class="td-muted">二维码内含充电桩编号（chargerCode），扫码后即可查看实时状态与光伏优惠时段。</view>
    </view>

    <view v-else-if="loading" class="td-card empty">
      <view class="td-muted">正在获取充电桩状态…</view>
    </view>

    <template v-else-if="detail">
      <view class="td-card">
        <view class="row">
          <view>
            <view class="charger__name">{{ detail.charger.chargerName }}</view>
            <view class="td-muted">{{ detail.charger.chargerCode }}</view>
          </view>
          <view class="pill" :class="detail.charger.isOnline ? 'pill--online' : 'pill--offline'">
            {{ detail.charger.isOnline ? '在线' : '离线' }}
          </view>
        </view>

        <view class="meta">
          <view class="meta__item">
            <text class="td-muted">运行状态</text>
            <text class="meta__value">{{ opStatusText(detail.charger.opStatus) }}</text>
          </view>
          <view class="meta__item">
            <text class="td-muted">断路器</text>
            <text class="meta__value">{{ relayText(detail.charger.relayState) }}</text>
          </view>
          <view class="meta__item">
            <text class="td-muted">实时功率</text>
            <text class="meta__value">{{ powerText(detail.charger.lastPowerW) }}</text>
          </view>
        </view>

        <view v-if="detail.charger.currentOrderNo" class="alert">
          该充电桩正在充电中，可前往「我的充电账单」查看归属订单。
        </view>
      </view>

      <view class="td-card slot-now" :class="isPvNow ? 'slot-now--pv' : 'slot-now--grid'">
        <view class="slot-now__tag">{{ isPvNow ? '光伏绿电优惠中' : '当前为市电时段' }}</view>
        <view class="slot-now__name">{{ currentSlot ? currentSlot.label : '—' }}</view>
        <view class="slot-now__line">
          <text>{{ currentSlot ? slotRangeText(currentSlot) : '' }}</text>
          <text class="slot-now__price">{{ currentSlot ? currentSlot.priceFen : '—' }} 分/度</text>
        </view>
        <view class="slot-now__tip">
          光伏时段电价更低，建议日光充足时段充电，减排又省钱。
        </view>
      </view>

      <view class="td-card">
        <view class="section-title">全天分时电价</view>
        <view
          v-for="slot in detail.tariff.timeSlots"
          :key="slot.code"
          class="slot-row"
          :class="{ 'slot-row--active': currentSlot && currentSlot.code === slot.code }"
        >
          <view class="slot-row__left">
            <view class="slot-row__label">
              {{ slot.label }}
              <text v-if="slot.code === 'PV'" class="slot-row__badge">光伏</text>
            </view>
            <view class="td-muted">{{ slotRangeText(slot) }}</view>
          </view>
          <view class="slot-row__price">{{ slot.priceFen }} 分/度</view>
        </view>
        <view class="td-muted tariff-version">电价版本 v{{ detail.tariff.versionNo }}</view>
      </view>

      <view class="td-card">
        <view class="section-title">预付充电金</view>
        <view class="prepay-options">
          <view
            v-for="option in prepayOptions"
            :key="option"
            class="prepay-option"
            :class="{ 'prepay-option--active': option === prepayFen }"
            @tap="prepayFen = option"
          >
            ¥{{ fenToYuan(option) }}
          </view>
        </view>
        <view class="td-muted prepay-tip">
          预付金仅作额度冻结，实际电费按分钟切片计费；充电结束后未消耗部分将全额原路退回微信。
        </view>

        <view
          class="td-btn"
          :class="{ 'td-btn--disabled': submitting || !detail.charger.isOnline }"
          @tap="startCharging"
        >
          {{ submitting ? '正在创建订单…' : '微信支付并开始充电' }}
        </view>
      </view>

      <view class="link-row" @tap="goOrders">
        <text>查看我的充电账单</text>
        <text class="link-row__arrow">›</text>
      </view>
    </template>

    <view v-else class="td-card empty">
      <view class="empty__title">未找到该充电桩</view>
      <view class="td-muted">请确认二维码是否来自本园区充电桩，或联系管理员核对设备编号。</view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onShow, onPullDownRefresh, onUnload } from '@dcloudio/uni-app';
import { DEFAULT_PREPAY_AMOUNT_FEN } from '@tdcharge/shared';
import {
  createChargingOrder,
  fetchChargerByCode,
  parseChargerCodeFromScan,
  uniBridge,
  ApiError,
  type ChargerDetailDto,
} from '../../api/client';
import { findCurrentSlot, isPvSlot, slotRangeText } from '../../utils/tariff';
import { fenToYuan, powerText } from '../../utils/format';
import { useAuthStore } from '../../stores/auth';

const auth = useAuthStore();

const code = ref('');
const detail = ref<ChargerDetailDto | null>(null);
const loading = ref(false);
const submitting = ref(false);
const nowMs = ref(Date.now());
const prepayFen = ref(DEFAULT_PREPAY_AMOUNT_FEN);

let slotTimer: ReturnType<typeof setInterval> | null = null;

const currentSlot = computed(() =>
  detail.value ? findCurrentSlot(detail.value.tariff.timeSlots, nowMs.value) : null
);
const isPvNow = computed(() => isPvSlot(currentSlot.value));
const prepayOptions = computed(() => {
  const options = detail.value?.prepayOptionsFen ?? [];
  return options.length > 0 ? options : [DEFAULT_PREPAY_AMOUNT_FEN];
});

onLoad((options?: Record<string, string>) => {
  if (!auth.isBound) {
    uniBridge().redirectTo({ url: '/pages/bind/index' });
    return;
  }
  if (options && options.chargerCode) {
    void load(options.chargerCode);
  } else {
    void load('');
  }
  slotTimer = setInterval(() => {
    nowMs.value = Date.now();
  }, 30_000);
});

onShow(() => {
  nowMs.value = Date.now();
});

onUnload(() => {
  if (slotTimer) clearInterval(slotTimer);
  slotTimer = null;
});

onPullDownRefresh(async () => {
  await load(code.value);
  uniBridge().showToast({ title: '已刷新', icon: 'none' });
});

async function load(chargerCode: string): Promise<void> {
  code.value = chargerCode;
  if (chargerCode === '') {
    detail.value = null;
    return;
  }
  loading.value = true;
  try {
    const result = await fetchChargerByCode(chargerCode);
    detail.value = result;
    prepayFen.value = result.prepayDefaultFen || DEFAULT_PREPAY_AMOUNT_FEN;
  } catch (error) {
    detail.value = null;
    showError(error, '获取充电桩信息失败');
  } finally {
    loading.value = false;
  }
}

function scan(): void {
  uniBridge().scanCode({
    success: (res) => {
      const parsed = parseChargerCodeFromScan(res.result);
      if (!parsed) {
        uniBridge().showToast({ title: '二维码无法识别，请扫描桩体二维码', icon: 'none' });
        return;
      }
      void load(parsed);
    },
    fail: () => uniBridge().showToast({ title: '已取消扫码', icon: 'none' }),
  });
}

async function startCharging(): Promise<void> {
  if (!detail.value || submitting.value) return;
  if (!detail.value.charger.isOnline) {
    uniBridge().showToast({ title: '充电桩当前离线，暂不可充电', icon: 'none' });
    return;
  }
  submitting.value = true;
  try {
    const order = await createChargingOrder({
      chargerCode: detail.value.charger.chargerCode,
      prepayAmountFen: prepayFen.value,
    });

    const payResult = await new Promise<boolean>((resolve) => {
      uniBridge().requestPayment({
        provider: 'wxpay',
        timeStamp: order.payParams.timeStamp,
        nonceStr: order.payParams.nonceStr,
        package: order.payParams.package,
        signType: order.payParams.signType,
        paySign: order.payParams.paySign,
        success: () => resolve(true),
        fail: () => resolve(false),
      });
    });

    if (!payResult) {
      uniBridge().showToast({ title: '支付已取消，未启动充电', icon: 'none' });
      return;
    }

    uniBridge().redirectTo({
      url: `/pages/charging/index?orderNo=${order.orderNo}&startTs=${order.createdAtMs}`,
    });
  } catch (error) {
    showError(error, '创建充电订单失败');
  } finally {
    submitting.value = false;
  }
}

function goOrders(): void {
  uniBridge().navigateTo({ url: '/pages/orders/index' });
}

function opStatusText(status: string): string {
  const map: Record<string, string> = {
    IDLE: '空闲可用',
    OPENING: '合闸中',
    CHARGING: '充电中',
    FAULT: '故障告警',
    OFFLINE: '离线',
    SPARE: '备用机',
  };
  return map[status] ?? status;
}

function relayText(state: string): string {
  const map: Record<string, string> = { OPEN: '已分闸', CLOSED: '已合闸', UNKNOWN: '状态未知' };
  return map[state] ?? state;
}

function showError(error: unknown, fallback: string): void {
  const message = error instanceof ApiError || error instanceof Error ? error.message : fallback;
  uniBridge().showToast({ title: message, icon: 'none', duration: 2600 });
}
</script>

<style scoped>
.charger {
  padding-bottom: 60rpx;
}

.charger__scanbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 28rpx 32rpx;
  background: #ffffff;
  border-bottom: 2rpx solid var(--td-line);
}

.charger__code {
  display: flex;
  flex-direction: column;
}

.charger__code-label {
  font-size: 24rpx;
  color: var(--td-muted);
}

.charger__code-value {
  font-size: 32rpx;
  font-weight: 600;
  letter-spacing: 1rpx;
}

.charger__scan-btn {
  padding: 16rpx 36rpx;
  border-radius: 999rpx;
  background: var(--td-green);
  color: #ffffff;
  font-size: 28rpx;
}

.row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}

.charger__name {
  font-size: 36rpx;
  font-weight: 700;
}

.pill {
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
}

.pill--online {
  background: var(--td-green-light);
  color: var(--td-green);
}

.pill--offline {
  background: #f0f1f0;
  color: var(--td-muted);
}

.meta {
  display: flex;
  margin-top: 32rpx;
  padding-top: 28rpx;
  border-top: 2rpx solid var(--td-line);
}

.meta__item {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.meta__value {
  font-size: 30rpx;
  font-weight: 600;
}

.alert {
  margin-top: 28rpx;
  padding: 20rpx 24rpx;
  border-radius: 14rpx;
  background: #fdf3ea;
  color: var(--td-warn);
  font-size: 26rpx;
}

.slot-now {
  border-left: 8rpx solid var(--td-green);
}

.slot-now--grid {
  border-left-color: #b9c4bd;
}

.slot-now__tag {
  display: inline-block;
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
  background: var(--td-green);
  color: #ffffff;
  font-size: 22rpx;
}

.slot-now--grid .slot-now__tag {
  background: #8b9a92;
}

.slot-now__name {
  margin-top: 20rpx;
  font-size: 38rpx;
  font-weight: 700;
}

.slot-now__line {
  display: flex;
  justify-content: space-between;
  margin-top: 14rpx;
  font-size: 28rpx;
  color: var(--td-muted);
}

.slot-now__price {
  color: var(--td-green);
  font-weight: 700;
}

.slot-now__tip {
  margin-top: 18rpx;
  font-size: 24rpx;
  color: var(--td-muted);
  line-height: 1.6;
}

.section-title {
  font-size: 30rpx;
  font-weight: 700;
  margin-bottom: 20rpx;
}

.slot-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 22rpx 0;
  border-bottom: 2rpx solid var(--td-line);
}

.slot-row--active {
  background: var(--td-green-light);
  border-radius: 14rpx;
  padding-left: 20rpx;
  padding-right: 20rpx;
}

.slot-row__label {
  font-size: 28rpx;
  font-weight: 600;
}

.slot-row__badge {
  margin-left: 12rpx;
  padding: 4rpx 12rpx;
  border-radius: 8rpx;
  background: var(--td-green);
  color: #ffffff;
  font-size: 20rpx;
}

.slot-row__price {
  font-size: 28rpx;
  font-weight: 700;
  color: var(--td-green);
}

.tariff-version {
  margin-top: 20rpx;
}

.prepay-options {
  display: flex;
  gap: 20rpx;
  margin-bottom: 24rpx;
}

.prepay-option {
  flex: 1;
  text-align: center;
  padding: 24rpx 0;
  border-radius: 14rpx;
  border: 2rpx solid var(--td-line);
  font-size: 30rpx;
  font-weight: 600;
}

.prepay-option--active {
  border-color: var(--td-green);
  background: var(--td-green-light);
  color: var(--td-green);
}

.prepay-tip {
  margin-bottom: 28rpx;
  line-height: 1.6;
}

.link-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 8rpx 24rpx 0;
  padding: 28rpx 32rpx;
  border-radius: 20rpx;
  background: #ffffff;
  font-size: 28rpx;
  color: var(--td-green);
  font-weight: 600;
}

.link-row__arrow {
  color: var(--td-muted);
}

.empty {
  text-align: center;
}

.empty__title {
  font-size: 30rpx;
  font-weight: 600;
  margin-bottom: 16rpx;
}
</style>
