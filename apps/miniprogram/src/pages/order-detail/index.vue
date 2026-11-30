<template>
  <view class="detail">
    <view v-if="!order" class="td-card empty">
      <view class="empty__title">{{ errorText || '正在加载账单…' }}</view>
      <view v-if="errorText" class="td-btn td-btn--ghost empty__btn" @tap="load">重新加载</view>
    </view>

    <template v-else>
      <view class="detail__hero">
        <view class="detail__hero-label">实扣电费</view>
        <view class="detail__hero-amount">{{ yuanText(order.actualAmountFen) }}</view>
        <view class="detail__hero-sub">
          预付 {{ yuanText(order.prepayAmountFen) }} · 原路退差 {{ yuanText(order.refundAmountFen) }}
        </view>
        <view class="detail__hero-tag">{{ refundText(order.refundStatus) }}</view>
      </view>

      <view class="td-card">
        <view class="section-title">电量明细</view>
        <view class="bar">
          <view class="bar__pv" :style="{ width: pvPercent + '%' }"></view>
        </view>
        <view class="bar-legend">
          <text class="bar-legend__pv">光伏绿电 {{ kwhText(order.pvKwh) }}</text>
          <text class="td-muted">市电 {{ kwhText(order.gridKwh) }}</text>
        </view>

        <view v-if="order.slices.length > 0" class="slices">
          <view v-for="slice in order.slices" :key="slice.code" class="slice">
            <view class="slice__left">
              <text class="slice__label">{{ slice.label }}</text>
              <text class="td-muted">{{ slice.priceFen }} 分/度 · {{ kwhText(slice.kwh) }}</text>
            </view>
            <text class="slice__fee">{{ yuanText(slice.feeFen) }}</text>
          </view>
        </view>
        <view v-else class="td-muted">本次未产生有效电量消耗。</view>
      </view>

      <view class="td-card">
        <view class="section-title">计费与表底</view>
        <view class="kv"><text class="td-muted">总用电量</text><text>{{ kwhText(order.totalKwh) }}</text></view>
        <view class="kv"><text class="td-muted">起始表底</text><text>{{ order.startKwh ? kwhText(order.startKwh) : '—' }}</text></view>
        <view class="kv"><text class="td-muted">结束表底</text><text>{{ order.endKwh ? kwhText(order.endKwh) : '待补报' }}</text></view>
        <view class="kv"><text class="td-muted">结束原因</text><text>{{ stopReasonText(order.stopReason) }}</text></view>
        <view class="kv"><text class="td-muted">开始充电</text><text>{{ formatDateTime(order.chargingStartedAt) }}</text></view>
        <view class="kv"><text class="td-muted">结束充电</text><text>{{ formatDateTime(order.endedAt) }}</text></view>
        <view class="kv"><text class="td-muted">结算完成</text><text>{{ formatDateTime(order.settledAt) }}</text></view>
      </view>

      <view class="td-card">
        <view class="section-title">退款说明</view>
        <view class="td-muted refund-tip">{{ refundTip }}</view>
      </view>

      <view class="detail__actions">
        <view class="td-btn td-btn--ghost action" @tap="goOrders">我的账单</view>
        <view class="td-btn action" @tap="goCharge">再次充电</view>
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import { fetchOrderDetail, uniBridge, type MobileOrderDetailDto, type RefundStatus } from '../../api/client';
import { formatDateTime, kwhText, yuanText } from '../../utils/format';

const orderNo = ref('');
const order = ref<MobileOrderDetailDto | null>(null);
const errorText = ref('');

const pvPercent = computed(() => {
  if (!order.value) return 0;
  const total = Number(order.value.totalKwh);
  const pv = Number(order.value.pvKwh);
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((pv / total) * 100)));
});

const refundTip = computed(() => {
  if (!order.value) return '';
  const map: Record<RefundStatus, string> = {
    NONE: '本次为全额消费，无退差。',
    PENDING: '退差申请已提交，等待微信受理。',
    PROCESSING: '退差处理中，通常 1-3 个工作日到账。',
    SUCCESS: '退差已成功原路退回到微信支付账户。',
    FAILED: '退差暂未成功，系统将自动重试，如超时未到账请联系管理员。',
  };
  return map[order.value.refundStatus];
});

onLoad((options?: Record<string, string>) => {
  orderNo.value = options?.orderNo ?? '';
  void load();
});

async function load(): Promise<void> {
  if (orderNo.value === '') {
    errorText.value = '缺少订单号';
    return;
  }
  errorText.value = '';
  try {
    order.value = await fetchOrderDetail(orderNo.value);
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : '账单加载失败';
  }
}

function refundText(status: RefundStatus): string {
  const map: Record<RefundStatus, string> = {
    NONE: '无需退差',
    PENDING: '退差待受理',
    PROCESSING: '退差处理中',
    SUCCESS: '退差已到账',
    FAILED: '退差异常',
  };
  return map[status];
}

function stopReasonText(reason: string | null): string {
  const map: Record<string, string> = {
    USER_CLICK: '用户主动结束',
    LOW_POWER_15M: '满充自动断电',
    PREPAY_EXHAUSTED: '预付电费用尽',
    OPEN_TIMEOUT_15S: '合闸超时退款',
    ADMIN_FORCE: '管理员强制结束',
  };
  return reason ? (map[reason] ?? reason) : '—';
}

function goOrders(): void {
  uniBridge().redirectTo({ url: '/pages/orders/index' });
}

function goCharge(): void {
  uniBridge().redirectTo({ url: '/pages/charger/index' });
}
</script>

<style scoped>
.detail {
  padding-bottom: 80rpx;
}

.detail__hero {
  padding: 72rpx 32rpx 56rpx;
  background: linear-gradient(160deg, #0b6e4f 0%, #08553c 100%);
  color: #ffffff;
}

.detail__hero-label {
  font-size: 26rpx;
  opacity: 0.8;
}

.detail__hero-amount {
  margin-top: 12rpx;
  font-size: 84rpx;
  font-weight: 700;
}

.detail__hero-sub {
  margin-top: 16rpx;
  font-size: 26rpx;
  opacity: 0.85;
}

.detail__hero-tag {
  display: inline-block;
  margin-top: 24rpx;
  padding: 8rpx 24rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.18);
  font-size: 24rpx;
}

.section-title {
  font-size: 30rpx;
  font-weight: 700;
  margin-bottom: 24rpx;
}

.bar {
  display: flex;
  height: 20rpx;
  border-radius: 999rpx;
  overflow: hidden;
  background: #e9edeb;
}

.bar__pv {
  height: 100%;
  background: var(--td-green);
}

.bar-legend {
  display: flex;
  justify-content: space-between;
  margin-top: 18rpx;
  font-size: 26rpx;
}

.bar-legend__pv {
  color: var(--td-green);
  font-weight: 600;
}

.slices {
  margin-top: 24rpx;
  padding-top: 24rpx;
  border-top: 2rpx solid var(--td-line);
}

.slice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18rpx 0;
}

.slice__left {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.slice__label {
  font-size: 28rpx;
  font-weight: 600;
}

.slice__fee {
  font-size: 30rpx;
  font-weight: 700;
}

.kv {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18rpx 0;
  border-bottom: 2rpx solid var(--td-line);
  font-size: 28rpx;
}

.kv:last-child {
  border-bottom: none;
}

.refund-tip {
  line-height: 1.7;
}

.detail__actions {
  display: flex;
  gap: 24rpx;
  margin: 32rpx 24rpx 0;
}

.action {
  flex: 1;
}

.empty {
  margin-top: 120rpx;
  text-align: center;
}

.empty__title {
  font-size: 30rpx;
  font-weight: 600;
}

.empty__btn {
  margin-top: 32rpx;
}
</style>
