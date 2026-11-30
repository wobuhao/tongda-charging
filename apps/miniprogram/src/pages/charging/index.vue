<template>
  <view class="charging">
    <view class="charging__head">
      <view class="charging__kwh">{{ status ? status.chargedKwh : '0.000' }}<text class="charging__kwh-unit">kWh</text></view>
      <view class="charging__sub">{{ phaseText }}</view>
    </view>

    <view v-if="phase === 'opening'" class="td-card">
      <view class="section-title">正在合闸通电</view>
      <view class="progress">
        <view class="progress__bar" :style="{ width: openingProgress + '%' }"></view>
      </view>
      <view class="countdown">
        <text class="countdown__num">{{ remainingSec }}</text>
        <text class="td-muted">秒内完成合闸，请勿离开或拔枪</text>
      </view>
      <view class="td-muted tip">
        若 {{ timeoutSec }} 秒内未能成功通电，系统将自动分闸并为您微信全额原路退款，无需人工申诉。
      </view>
    </view>

    <view v-else-if="phase === 'charging'" class="td-card">
      <view class="grid">
        <view class="grid__cell">
          <text class="td-muted">实时功率</text>
          <text class="grid__value">{{ status ? powerText(status.powerW) : '—' }}</text>
        </view>
        <view class="grid__cell">
          <text class="td-muted">充电时长</text>
          <text class="grid__value">{{ status ? formatDuration(status.durationSec) : '—' }}</text>
        </view>
        <view class="grid__cell">
          <text class="td-muted">预估电费</text>
          <text class="grid__value">{{ status ? yuanText(status.estimatedFeeFen) : '—' }}</text>
        </view>
        <view class="grid__cell">
          <text class="td-muted">当前时段</text>
          <text class="grid__value">{{ status ? status.currentSlotCode : '—' }}</text>
        </view>
      </view>

      <view class="td-muted tip">
        <text v-if="status && status.currentSlotCode === 'PV'">当前为光伏绿电优惠时段，电价更低。</text>
        <text v-else>当前为市电时段，光伏优惠时段电价更低。</text>
        满充或拔枪后功率低于阈值 15 分钟将自动断电结算。
      </view>

      <view class="td-btn" @tap="stopCharging">{{ stopping ? '正在结束…' : '结束充电' }}</view>
    </view>

    <view v-else-if="phase === 'settling'" class="td-card">
      <view class="section-title">正在结算</view>
      <view class="td-muted tip">正在读取断路器稳态表底并生成账单，请稍候…</view>
      <view class="td-btn" @tap="openDetail">查看账单</view>
    </view>

    <view v-else-if="phase === 'refunded'" class="td-card">
      <view class="section-title">已全额原路退款</view>
      <view class="td-muted tip">
        本次充电未成功通电（15 秒合闸超时），预付金已发起微信全额原路退款，通常 1-3 个工作日到账。
      </view>
      <view class="td-btn" @tap="openDetail">查看账单</view>
    </view>

    <view v-else class="td-card">
      <view class="section-title">正在获取充电状态…</view>
      <view class="td-muted tip">{{ errorText || '首次连接设备可能需要几秒钟。' }}</view>
      <view class="td-btn td-btn--ghost" @tap="refresh">手动刷新</view>
    </view>

    <view class="charging__foot td-muted">订单号 {{ orderNo }}</view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { onHide, onLoad, onShow, onUnload } from '@dcloudio/uni-app';
import { RELAY_OPEN_TIMEOUT_MS } from '@tdcharge/shared';
import { fetchChargingStatus, requestStopCharging, uniBridge, type ChargingStatusDto } from '../../api/client';
import { formatDuration, powerText, yuanText } from '../../utils/format';

const POLL_FAST_MS = 5_000;
const POLL_IDLE_MS = 15_000;

type Phase = 'opening' | 'charging' | 'settling' | 'refunded' | 'unknown';

const orderNo = ref('');
const startTs = ref(Date.now());
const status = ref<ChargingStatusDto | null>(null);
const phase = ref<Phase>('unknown');
const nowMs = ref(Date.now());
const stopping = ref(false);
const errorText = ref('');

let pollTimer: ReturnType<typeof setInterval> | null = null;
let tickTimer: ReturnType<typeof setInterval> | null = null;

const timeoutSec = Math.round(RELAY_OPEN_TIMEOUT_MS / 1000);
const remainingMs = computed(() => Math.max(0, RELAY_OPEN_TIMEOUT_MS - (nowMs.value - startTs.value)));
const remainingSec = computed(() => Math.ceil(remainingMs.value / 1000));
const openingProgress = computed(() => {
  const ratio = 1 - remainingMs.value / RELAY_OPEN_TIMEOUT_MS;
  return Math.min(100, Math.max(4, Math.round(ratio * 100)));
});
const phaseText = computed(() => {
  const map: Record<Phase, string> = {
    opening: '合闸通电中',
    charging: '充电中',
    settling: '结算中',
    refunded: '已退款',
    unknown: '连接中',
  };
  return map[phase.value];
});

onLoad((options?: Record<string, string>) => {
  orderNo.value = options?.orderNo ?? '';
  const parsedTs = Number(options?.startTs);
  startTs.value = Number.isFinite(parsedTs) && parsedTs > 0 ? parsedTs : Date.now();
  startTick();
  void refresh();
  startPolling(POLL_FAST_MS);
});

onShow(() => {
  // 切回前台：立即刷新并恢复高频轮询
  startTick();
  void refresh();
  startPolling(POLL_FAST_MS);
});

onHide(() => {
  // 切后台：暂停秒级倒计时并把轮询降频，降低设备与网络开销
  stopTick();
  startPolling(POLL_IDLE_MS);
});

onUnload(() => {
  stopAllTimers();
});

function startTick(): void {
  stopTick();
  tickTimer = setInterval(() => {
    nowMs.value = Date.now();
  }, 1_000);
}

function stopTick(): void {
  if (tickTimer) clearInterval(tickTimer);
  tickTimer = null;
}

function startPolling(intervalMs: number): void {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    void refresh();
  }, intervalMs);
}

function stopAllTimers(): void {
  if (pollTimer) clearInterval(pollTimer);
  if (tickTimer) clearInterval(tickTimer);
  pollTimer = null;
  tickTimer = null;
}

async function refresh(): Promise<void> {
  if (orderNo.value === '') return;
  try {
    const current = await fetchChargingStatus(orderNo.value);
    status.value = current;
    errorText.value = '';

    if (current.status === 'CHARGING') {
      phase.value = 'charging';
      return;
    }
    if (current.status === 'OPEN_FAILED_REFUNDING' || current.status === 'REFUNDED_ABNORMAL') {
      phase.value = 'refunded';
      stopAllTimers();
      return;
    }
    if (current.status === 'STOPPING' || current.status === 'SETTLE_PENDING_SYNC' || current.status === 'SETTLING') {
      phase.value = 'settling';
      return;
    }
    if (current.status === 'COMPLETED') {
      stopAllTimers();
      openDetail();
      return;
    }
    phase.value = remainingMs.value > 0 ? 'opening' : 'unknown';
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : '获取充电状态失败';
  }
}

async function stopCharging(): Promise<void> {
  if (stopping.value || orderNo.value === '') return;
  stopping.value = true;
  try {
    await requestStopCharging(orderNo.value);
    phase.value = 'settling';
  } catch (error) {
    uniBridge().showToast({
      title: error instanceof Error ? error.message : '结束充电失败，请重试',
      icon: 'none',
    });
  } finally {
    stopping.value = false;
  }
}

function openDetail(): void {
  uniBridge().redirectTo({ url: `/pages/order-detail/index?orderNo=${orderNo.value}` });
}
</script>

<style scoped>
.charging {
  min-height: 100vh;
  padding-bottom: 60rpx;
}

.charging__head {
  padding: 64rpx 32rpx 48rpx;
  background: linear-gradient(160deg, #0b6e4f 0%, #08553c 100%);
  color: #ffffff;
}

.charging__kwh {
  font-size: 88rpx;
  font-weight: 700;
  letter-spacing: -1rpx;
}

.charging__kwh-unit {
  margin-left: 12rpx;
  font-size: 30rpx;
  font-weight: 400;
  opacity: 0.8;
}

.charging__sub {
  margin-top: 12rpx;
  font-size: 28rpx;
  opacity: 0.82;
}

.section-title {
  font-size: 30rpx;
  font-weight: 700;
  margin-bottom: 24rpx;
}

.progress {
  height: 16rpx;
  border-radius: 999rpx;
  background: var(--td-bg);
  overflow: hidden;
}

.progress__bar {
  height: 100%;
  border-radius: 999rpx;
  background: var(--td-green);
  transition: width 0.4s linear;
}

.countdown {
  display: flex;
  align-items: baseline;
  gap: 12rpx;
  margin-top: 28rpx;
}

.countdown__num {
  font-size: 64rpx;
  font-weight: 700;
  color: var(--td-green);
}

.tip {
  margin-top: 20rpx;
  line-height: 1.6;
}

.grid {
  display: flex;
  flex-wrap: wrap;
}

.grid__cell {
  width: 50%;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  padding: 24rpx 0;
}

.grid__value {
  font-size: 34rpx;
  font-weight: 700;
}

.charging__foot {
  margin: 8rpx 48rpx 0;
  text-align: center;
}
</style>
