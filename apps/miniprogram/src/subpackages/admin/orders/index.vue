<template>
  <view class="ao">
    <view class="td-card">
      <view class="head__title">异常单核销</view>
      <view class="td-muted head__hint">
        掉电/通信中断导致未能回传结束表底的挂起订单，需人工补录真实结束表底后由后端闭环结算并原路退差。
      </view>
    </view>

    <view v-for="row in items" :key="row.orderNo" class="td-card od">
      <view class="od__top">
        <view>
          <view class="od__name">{{ row.chargerName }}</view>
          <view class="td-muted">{{ row.chargerCode }} · {{ row.orderNo }}</view>
        </view>
        <view class="pill pill--warn">待核销</view>
      </view>

      <view class="od__grid">
        <view class="cell">
          <text class="td-muted">员工</text>
          <text class="cell__value">{{ row.empName }}（{{ row.empNo }}）</text>
        </view>
        <view class="cell">
          <text class="td-muted">预付金额</text>
          <text class="cell__value">{{ yuanText(row.prepayAmountFen) }}</text>
        </view>
        <view class="cell">
          <text class="td-muted">起始表底</text>
          <text class="cell__value">{{ row.startKwh ?? '—' }} kWh</text>
        </view>
        <view class="cell">
          <text class="td-muted">最后上报表底</text>
          <text class="cell__value">{{ row.lastReportedKwh ?? '—' }} kWh</text>
        </view>
        <view class="cell">
          <text class="td-muted">开始充电</text>
          <text class="cell__value">{{ formatDateTime(row.startedAt) }}</text>
        </view>
        <view class="cell">
          <text class="td-muted">挂起时间</text>
          <text class="cell__value">{{ formatDateTime(row.suspendedAt) }}</text>
        </view>
      </view>

      <view class="od__reason">
        <text class="td-muted">挂起原因：{{ row.reason }}</text>
      </view>

      <view class="td-btn od__btn" @tap="openSettle(row)">补录表底并核销</view>
    </view>

    <view v-if="!loading && items.length === 0" class="td-card">
      <view class="td-muted">当前没有需要核销的异常挂起单。</view>
    </view>
    <view v-if="loading" class="td-muted page__tip">加载中…</view>
    <view v-if="errorText" class="td-muted page__tip">{{ errorText }}</view>

    <view v-if="settling" class="modal">
      <view class="modal__mask" @tap="closeSettle" />
      <view class="modal__panel">
        <view class="modal__title">核销 {{ settling.orderNo }}</view>
        <view class="td-muted modal__hint">
          补录的结束表底必须大于等于起始表底（{{ settling.startKwh ?? '—' }} kWh）。
        </view>
        <view class="field">
          <text class="field__label">结束表底</text>
          <input v-model="endKwh" class="field__input" type="digit" placeholder="如 128.456" />
        </view>
        <view class="field field--col">
          <text class="field__label">核销备注</text>
          <textarea v-model="remark" class="field__area" :maxlength="200" placeholder="如：现场抄表核对，表底 128.456" />
        </view>
        <view v-if="validationError" class="err">{{ validationError }}</view>
        <view class="modal__actions">
          <view class="td-btn td-btn--ghost modal__btn" @tap="closeSettle">取消</view>
          <view class="td-btn modal__btn" :class="{ 'td-btn--disabled': saving }" @tap="submit">确认核销</view>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app';
import { fetchAbnormalOrders, settleAbnormalOrder, type AbnormalOrderDto } from '../../../api/admin';
import { uniBridge } from '../../../api/client';
import { formatDateTime, yuanText } from '../../../utils/format';

const items = ref<AbnormalOrderDto[]>([]);
const loading = ref(false);
const saving = ref(false);
const errorText = ref('');

const settling = ref<AbnormalOrderDto | null>(null);
const endKwh = ref('');
const remark = ref('');
const validationError = ref('');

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
    const result = await fetchAbnormalOrders();
    items.value = result.items;
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : '异常单加载失败';
  } finally {
    loading.value = false;
  }
}

function openSettle(row: AbnormalOrderDto): void {
  settling.value = row;
  endKwh.value = row.lastReportedKwh ?? '';
  remark.value = '';
  validationError.value = '';
}

function closeSettle(): void {
  settling.value = null;
  validationError.value = '';
}

function submit(): void {
  const current = settling.value;
  if (!current || saving.value) return;
  const value = Number(endKwh.value);
  if (!Number.isFinite(value) || value < 0) {
    validationError.value = '请填写有效的结束表底';
    return;
  }
  const start = current.startKwh === null ? null : Number(current.startKwh);
  if (start !== null && Number.isFinite(start) && value < start) {
    validationError.value = `结束表底不得小于起始表底 ${current.startKwh} kWh`;
    return;
  }
  if (remark.value.trim().length < 2) {
    validationError.value = '请填写核销备注（至少 2 个字符）';
    return;
  }
  validationError.value = '';
  uniBridge().showModal({
    title: '二次确认',
    content: `确认核销 ${current.orderNo}？核销后系统将按实际电量结算并原路退差。`,
    confirmText: '确认核销',
    cancelText: '取消',
    confirmColor: '#0B6E4F',
    success: (res) => {
      if (res.confirm) void doSubmit(current, value.toFixed(3), remark.value.trim());
    },
  });
}

async function doSubmit(row: AbnormalOrderDto, kwh: string, note: string): Promise<void> {
  saving.value = true;
  try {
    const result = await settleAbnormalOrder(row.orderNo, kwh, note);
    uniBridge().showModal({
      title: '核销成功',
      content: `订单 ${result.orderNo} 已结算，原路退差 ${yuanText(result.refundAmountFen)}。`,
      showCancel: false,
      confirmText: '知道了',
      success: () => {
        closeSettle();
        void load();
      },
    });
  } catch (error) {
    validationError.value = error instanceof Error ? error.message : '核销失败';
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.ao {
  padding: 12rpx 0 60rpx;
}

.head__title {
  font-size: 34rpx;
  font-weight: 700;
}

.head__hint {
  margin-top: 12rpx;
  line-height: 1.5;
}

.od__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}

.od__name {
  font-size: 32rpx;
  font-weight: 700;
}

.pill {
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
}

.pill--warn {
  background: #fbece2;
  color: var(--td-warn);
}

.od__grid {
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
  font-size: 28rpx;
  font-weight: 600;
}

.od__reason {
  margin-top: 16rpx;
  padding-top: 16rpx;
  border-top: 2rpx solid var(--td-line);
}

.od__btn {
  margin-top: 24rpx;
  height: 80rpx;
  line-height: 80rpx;
  font-size: 28rpx;
}

.page__tip {
  text-align: center;
  margin-top: 24rpx;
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

.field {
  display: flex;
  align-items: center;
  margin-bottom: 18rpx;
}

.field--col {
  flex-direction: column;
  align-items: stretch;
  gap: 12rpx;
}

.field__label {
  width: 160rpx;
  font-size: 28rpx;
  color: var(--td-muted);
}

.field--col .field__label {
  width: auto;
}

.field__input {
  flex: 1;
  height: 76rpx;
  padding: 0 20rpx;
  border: 2rpx solid var(--td-line);
  border-radius: 14rpx;
  font-size: 28rpx;
}

.field__area {
  width: 100%;
  height: 150rpx;
  box-sizing: border-box;
  padding: 20rpx;
  border: 2rpx solid var(--td-line);
  border-radius: 14rpx;
  font-size: 28rpx;
}

.err {
  margin-top: 8rpx;
  padding: 18rpx;
  border-radius: 12rpx;
  background: #fbece2;
  color: var(--td-warn);
  font-size: 26rpx;
  line-height: 1.5;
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
