<template>
  <view class="dash">
    <view class="td-card head">
      <view class="head__title">设备大盘</view>
      <view class="td-muted">方案 A · USR-DR512 4G 网关（多从站 01~04）</view>
      <view class="stats">
        <view class="stat">
          <text class="stat__num">{{ onlineCount }}</text>
          <text class="td-muted">在线</text>
        </view>
        <view class="stat">
          <text class="stat__num stat__num--pv">{{ chargingCount }}</text>
          <text class="td-muted">充电中</text>
        </view>
        <view class="stat">
          <text class="stat__num stat__num--warn">{{ faultCount }}</text>
          <text class="td-muted">故障</text>
        </view>
        <view class="stat">
          <text class="stat__num">{{ offlineCount }}</text>
          <text class="td-muted">离线</text>
        </view>
      </view>
    </view>

    <view v-if="canManage" class="nav">
      <view class="nav__item" @tap="go('/subpackages/admin/whitelist/index')">
        <text class="nav__icon">☰</text>
        <text class="nav__text">员工白名单</text>
      </view>
      <view class="nav__item" @tap="go('/subpackages/admin/tariff/index')">
        <text class="nav__icon">◐</text>
        <text class="nav__text">光伏电价</text>
      </view>
      <view class="nav__item" @tap="go('/subpackages/admin/reports/index')">
        <text class="nav__icon">▤</text>
        <text class="nav__text">财务报表</text>
      </view>
      <view class="nav__item" @tap="go('/subpackages/admin/orders/index')">
        <text class="nav__icon">⚠</text>
        <text class="nav__text">异常单核销</text>
      </view>
    </view>

    <view v-if="!canManage" class="td-card">
      <view class="empty__title">无管理权限</view>
      <view class="td-muted">仅管理员 / 财务角色可访问设备大盘。</view>
    </view>

    <view v-for="item in items" :key="item.id" class="td-card dev">
      <view class="dev__top">
        <view>
          <view class="dev__name">{{ item.chargerName }}</view>
          <view class="td-muted">
            {{ item.chargerCode }} · 从站 {{ item.modbusSlaveId }} · {{ item.endpointSn }}
          </view>
        </view>
        <view class="pill" :class="pillClass(item)">
          {{ opStatusText(item.opStatus) }}
        </view>
      </view>

      <view class="dev__grid">
        <view class="cell">
          <text class="td-muted">断路器</text>
          <text class="cell__value" :class="relayClass(item.relayState)">{{ relayText(item.relayState) }}</text>
        </view>
        <view class="cell">
          <text class="td-muted">实时功率</text>
          <text class="cell__value">{{ powerText(item.lastPowerW) }}</text>
        </view>
        <view class="cell">
          <text class="td-muted">累计电量</text>
          <text class="cell__value">{{ kwhText(item.lastTotalKwh) }}</text>
        </view>
        <view class="cell">
          <text class="td-muted">心跳</text>
          <text class="cell__value">{{ item.isOnline ? formatDateTime(item.lastSeenAt) : '离线' }}</text>
        </view>
      </view>

      <view class="dev__foot">
        <text class="td-muted">断路器 SN {{ item.breakerSn }}</text>
      </view>

      <view class="dev__actions">
        <view
          class="td-btn dev__btn"
          :class="{ 'td-btn--disabled': busyId === item.id || item.relayState === 'CLOSED' }"
          @tap="askSwitch(item, 'RELAY_OPEN')"
        >
          应急分闸
        </view>
        <view
          class="td-btn td-btn--ghost dev__btn"
          :class="{ 'td-btn--disabled': busyId === item.id || item.relayState === 'OPEN' }"
          @tap="askSwitch(item, 'RELAY_CLOSE')"
        >
          应急合闸
        </view>
      </view>
    </view>

    <view v-if="loading" class="td-muted page__tip">加载中…</view>
    <view v-if="errorText" class="td-muted page__tip">{{ errorText }}</view>

    <view v-if="pending" class="modal">
      <view class="modal__mask" @tap="cancelSwitch" />
      <view class="modal__panel">
        <view class="modal__title">
          {{ pending.action === 'RELAY_OPEN' ? '应急分闸' : '应急合闸' }} · {{ pending.charger.chargerName }}
        </view>
        <view class="td-muted modal__hint">
          该操作将立即下发 4G 指令并记录审计日志，请填写操作原因。
        </view>
        <textarea
          v-model="reason"
          class="modal__input"
          :maxlength="120"
          placeholder="请输入操作原因（至少 2 个字符）"
        />
        <view class="modal__actions">
          <view class="td-btn td-btn--ghost modal__btn" @tap="cancelSwitch">取消</view>
          <view class="td-btn modal__btn" @tap="confirmSwitch">确认下发</view>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import { onHide, onPullDownRefresh, onShow } from '@dcloudio/uni-app';
import { fetchAdminChargers, emergencySwitch, canManageAdmin, type AdminChargerDto } from '../../../api/admin';
import { uniBridge } from '../../../api/client';
import { useAuthStore } from '../../../stores/auth';
import { formatDateTime, kwhText, powerText } from '../../../utils/format';
import type { ChargerOpStatus, RelayState } from '@tdcharge/shared';

const REFRESH_INTERVAL_MS = 10_000;

const auth = useAuthStore();
const canManage = computed(() => canManageAdmin(auth.profile?.role));

const items = ref<AdminChargerDto[]>([]);
const loading = ref(false);
const errorText = ref('');
const busyId = ref<number | null>(null);

const pending = ref<{ charger: AdminChargerDto; action: 'RELAY_OPEN' | 'RELAY_CLOSE' } | null>(null);
const reason = ref('');

let timer: ReturnType<typeof setInterval> | null = null;

const onlineCount = computed(() => items.value.filter((it) => it.isOnline).length);
const chargingCount = computed(() => items.value.filter((it) => it.opStatus === 'CHARGING').length);
const faultCount = computed(() => items.value.filter((it) => it.opStatus === 'FAULT').length);
const offlineCount = computed(() => items.value.filter((it) => !it.isOnline).length);

onShow(() => {
  void load();
  startTimer();
});

onHide(stopTimer);
onUnmounted(stopTimer);

onPullDownRefresh(async () => {
  await load();
  uniBridge().showToast({ title: '已刷新', icon: 'none' });
});

function startTimer(): void {
  stopTimer();
  timer = setInterval(() => {
    void load();
  }, REFRESH_INTERVAL_MS);
}

function stopTimer(): void {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

async function load(): Promise<void> {
  if (!canManage.value) return;
  if (loading.value) return;
  loading.value = true;
  errorText.value = '';
  try {
    const result = await fetchAdminChargers();
    items.value = result.items;
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : '设备状态加载失败';
  } finally {
    loading.value = false;
  }
}

function go(url: string): void {
  uniBridge().navigateTo({ url });
}

function askSwitch(charger: AdminChargerDto, action: 'RELAY_OPEN' | 'RELAY_CLOSE'): void {
  if (busyId.value !== null) return;
  if (action === 'RELAY_OPEN' && charger.relayState === 'CLOSED') {
    uniBridge().showToast({ title: '断路器已是分闸状态', icon: 'none' });
    return;
  }
  reason.value = '';
  pending.value = { charger, action };
}

function cancelSwitch(): void {
  pending.value = null;
  reason.value = '';
}

function confirmSwitch(): void {
  const current = pending.value;
  if (!current) return;
  const text = reason.value.trim();
  if (text.length < 2) {
    uniBridge().showToast({ title: '操作原因至少 2 个字符', icon: 'none' });
    return;
  }
  const verb = current.action === 'RELAY_OPEN' ? '分闸断电' : '合闸通电';
  uniBridge().showModal({
    title: '二次确认',
    content: `确认对 ${current.charger.chargerName}（${current.charger.chargerCode}）执行${verb}？`,
    confirmText: '确认执行',
    cancelText: '再想想',
    confirmColor: '#0B6E4F',
    success: (res) => {
      if (res.confirm) void submit(current.charger, current.action, text);
      else cancelSwitch();
    },
    fail: () => cancelSwitch(),
  });
}

async function submit(
  charger: AdminChargerDto,
  action: 'RELAY_OPEN' | 'RELAY_CLOSE',
  text: string
): Promise<void> {
  busyId.value = charger.id;
  try {
    await emergencySwitch({ chargerId: charger.id, action, reason: text });
    uniBridge().showToast({ title: '指令已下发', icon: 'success' });
    cancelSwitch();
    await load();
  } catch (error) {
    uniBridge().showToast({
      title: error instanceof Error ? error.message : '指令下发失败',
      icon: 'none',
    });
  } finally {
    busyId.value = null;
  }
}

function opStatusText(status: ChargerOpStatus): string {
  const map: Record<ChargerOpStatus, string> = {
    IDLE: '空闲',
    OPENING: '通电中',
    CHARGING: '充电中',
    FAULT: '故障',
    OFFLINE: '离线',
    SPARE: '备用',
  };
  return map[status];
}

function relayText(state: RelayState): string {
  const map: Record<RelayState, string> = { OPEN: '已分闸', CLOSED: '已合闸', UNKNOWN: '未知' };
  return map[state];
}

function relayClass(state: RelayState): string {
  if (state === 'CLOSED') return 'cell__value--pv';
  if (state === 'OPEN') return 'cell__value--warn';
  return '';
}

function pillClass(item: AdminChargerDto): string {
  if (item.opStatus === 'FAULT') return 'pill--warn';
  if (item.opStatus === 'CHARGING') return 'pill--pv';
  return 'pill--gray';
}
</script>

<style scoped>
.dash {
  padding: 12rpx 0 60rpx;
}

.head__title {
  font-size: 36rpx;
  font-weight: 700;
  margin-bottom: 8rpx;
}

.stats {
  display: flex;
  margin-top: 28rpx;
  padding-top: 24rpx;
  border-top: 2rpx solid var(--td-line);
}

.stat {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8rpx;
}

.stat__num {
  font-size: 40rpx;
  font-weight: 700;
}

.stat__num--pv {
  color: var(--td-green);
}

.stat__num--warn {
  color: var(--td-warn);
}

.nav {
  display: flex;
  flex-wrap: wrap;
  margin: 24rpx 24rpx 0;
  background: #ffffff;
  border-radius: 20rpx;
  padding: 12rpx 0;
  box-shadow: 0 4rpx 16rpx rgba(11, 110, 79, 0.06);
}

.nav__item {
  width: 25%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10rpx;
  padding: 20rpx 0;
}

.nav__icon {
  font-size: 40rpx;
  color: var(--td-green);
}

.nav__text {
  font-size: 24rpx;
  color: var(--td-ink);
}

.dev__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}
.dev__name {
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

.pill--warn {
  background: #fbece2;
  color: var(--td-warn);
}

.pill--gray {
  background: #f0f1f0;
  color: var(--td-muted);
}

.dev__grid {
  display: flex;
  flex-wrap: wrap;
  margin-top: 24rpx;
  padding-top: 24rpx;
  border-top: 2rpx solid var(--td-line);
}

.cell {
  width: 50%;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  padding: 14rpx 0;
}

.cell__value {
  font-size: 30rpx;
  font-weight: 600;
}

.cell__value--pv {
  color: var(--td-green);
}

.cell__value--warn {
  color: var(--td-warn);
}

.dev__foot {
  margin-top: 12rpx;
}

.dev__actions {
  display: flex;
  gap: 20rpx;
  margin-top: 24rpx;
}

.dev__btn {
  flex: 1;
  height: 80rpx;
  line-height: 80rpx;
  font-size: 28rpx;
}

.page__tip {
  text-align: center;
  margin-top: 24rpx;
}

.empty__title {
  font-size: 30rpx;
  font-weight: 600;
  margin-bottom: 16rpx;
}

.modal {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 99;
}

.modal__mask {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(15, 25, 20, 0.45);
}

.modal__panel {
  position: absolute;
  left: 40rpx;
  right: 40rpx;
  top: 50%;
  transform: translateY(-50%);
  background: #ffffff;
  border-radius: 24rpx;
  padding: 40rpx;
}

.modal__title {
  font-size: 32rpx;
  font-weight: 700;
}

.modal__hint {
  margin: 16rpx 0 24rpx;
  line-height: 1.5;
}

.modal__input {
  width: 100%;
  height: 160rpx;
  box-sizing: border-box;
  padding: 20rpx;
  border: 2rpx solid var(--td-line);
  border-radius: 16rpx;
  font-size: 28rpx;
}

.modal__actions {
  display: flex;
  gap: 20rpx;
  margin-top: 32rpx;
}

.modal__btn {
  flex: 1;
  height: 84rpx;
  line-height: 84rpx;
  font-size: 30rpx;
}
</style>
