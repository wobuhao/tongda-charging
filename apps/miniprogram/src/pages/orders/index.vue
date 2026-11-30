<template>
  <view class="orders">
    <view v-if="items.length === 0 && !loading" class="td-card empty">
      <view class="empty__title">暂无充电账单</view>
      <view class="td-muted">完成一次充电后，账单与退差记录会显示在这里。</view>
      <view class="td-btn td-btn--ghost empty__btn" @tap="goCharge">去扫码充电</view>
    </view>

    <view
      v-for="item in items"
      :key="item.orderNo"
      class="td-card order"
      @tap="openDetail(item.orderNo)"
    >
      <view class="order__top">
        <view>
          <view class="order__name">{{ item.chargerName }}</view>
          <view class="td-muted">{{ item.chargerCode }} · {{ formatDateTime(item.chargingStartedAt || item.endedAt) }}</view>
        </view>
        <view class="pill" :class="item.refundStatus === 'SUCCESS' ? 'pill--pv' : 'pill--gray'">
          {{ statusText(item.status) }}
        </view>
      </view>

      <view class="order__body">
        <view class="order__cell">
          <text class="td-muted">充电电量</text>
          <text class="order__value">{{ kwhText(item.totalKwh) }}</text>
        </view>
        <view class="order__cell">
          <text class="td-muted">光伏绿电</text>
          <text class="order__value order__value--pv">{{ kwhText(item.pvKwh) }}</text>
        </view>
        <view class="order__cell">
          <text class="td-muted">实扣电费</text>
          <text class="order__value">{{ yuanText(item.actualAmountFen) }}</text>
        </view>
        <view class="order__cell">
          <text class="td-muted">原路退差</text>
          <text class="order__value">{{ yuanText(item.refundAmountFen) }}</text>
        </view>
      </view>

      <view class="order__foot">
        <text class="td-muted">订单号 {{ item.orderNo }}</text>
        <text class="order__link">查看详情 ›</text>
      </view>
    </view>

    <view v-if="loading" class="td-muted orders__loading">加载中…</view>
    <view v-if="errorText" class="td-muted orders__loading">{{ errorText }}</view>
  </view>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app';
import { fetchMyOrders, uniBridge, type OrderListItemDto } from '../../api/client';
import { formatDateTime, kwhText, yuanText } from '../../utils/format';

const items = ref<OrderListItemDto[]>([]);
const loading = ref(false);
const errorText = ref('');

onShow(() => {
  void load();
});

onPullDownRefresh(async () => {
  await load();
  uniBridge().showToast({ title: '已刷新', icon: 'none' });
});

async function load(): Promise<void> {
  loading.value = true;
  errorText.value = '';
  try {
    const result = await fetchMyOrders();
    items.value = result.items;
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : '账单加载失败，请稍后重试';
  } finally {
    loading.value = false;
  }
}

function openDetail(orderNo: string): void {
  uniBridge().navigateTo({ url: `/pages/order-detail/index?orderNo=${orderNo}` });
}

function goCharge(): void {
  uniBridge().redirectTo({ url: '/pages/charger/index' });
}

function statusText(status: string): string {
  const map: Record<string, string> = {
    CREATED: '待支付',
    PAY_CLOSED: '已关闭',
    PAID_OPENING: '通电中',
    OPEN_FAILED_REFUNDING: '退款中',
    REFUNDED_ABNORMAL: '已退款',
    CHARGING: '充电中',
    STOPPING: '结束中',
    SETTLE_PENDING_SYNC: '待结算',
    SETTLING: '结算中',
    COMPLETED: '已完成',
  };
  return map[status] ?? status;
}
</script>

<style scoped>
.orders {
  padding: 12rpx 0 60rpx;
}

.order__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}

.order__name {
  font-size: 32rpx;
  font-weight: 700;
}

.pill {
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
}

.pill--pv {
  background: var(--td-green-light);
  color: var(--td-green);
}

.pill--gray {
  background: #f0f1f0;
  color: var(--td-muted);
}

.order__body {
  display: flex;
  flex-wrap: wrap;
  margin-top: 24rpx;
  padding-top: 24rpx;
  border-top: 2rpx solid var(--td-line);
}

.order__cell {
  width: 50%;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  padding: 14rpx 0;
}

.order__value {
  font-size: 30rpx;
  font-weight: 600;
}

.order__value--pv {
  color: var(--td-green);
}

.order__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 20rpx;
  padding-top: 20rpx;
  border-top: 2rpx solid var(--td-line);
}

.order__link {
  color: var(--td-green);
  font-size: 26rpx;
  font-weight: 600;
}

.empty {
  text-align: center;
}

.empty__title {
  font-size: 30rpx;
  font-weight: 600;
  margin-bottom: 16rpx;
}

.empty__btn {
  margin-top: 32rpx;
}

.orders__loading {
  text-align: center;
  margin-top: 24rpx;
}
</style>
