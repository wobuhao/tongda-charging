<template>
  <view class="tf">
    <view class="td-card">
      <view class="head">
        <view>
          <view class="head__title">光伏分时电价</view>
          <view class="td-muted">
            当前版本 v{{ current?.versionNo ?? '—' }} · 默认预付 {{ yuanText(defaultPrepayFen) }}
          </view>
        </view>
        <view class="pill pill--pv">UTC+8</view>
      </view>
      <view class="td-muted head__hint">
        时段必须无缝且无重叠地覆盖全天 1440 分钟（支持跨午夜，如 16:00 → 10:00）。
      </view>
      <view class="tools">
        <view class="td-btn td-btn--ghost tools__btn" @tap="startEdit">编辑新版本</view>
        <view class="td-btn td-btn--ghost tools__btn" @tap="syncPreview">按当前时间预览</view>
      </view>
    </view>

    <view class="td-card">
      <view class="sec__title">{{ editing ? '编辑中（未生效）' : '当前生效档位' }}</view>
      <view v-for="slot in displaySlots" :key="slot.code" class="slot" :class="{ 'slot--now': slot.code === nowCode }">
        <view class="slot__left">
          <view class="slot__name">
            {{ slot.label }}
            <text class="slot__code">{{ slot.code }}</text>
            <text v-if="slot.code === 'PV'" class="tag">绿电</text>
          </view>
          <view class="td-muted">{{ slotRangeText(slot) }}</view>
        </view>
        <view class="slot__price">{{ fenToYuan(slot.priceFen) }} 元/kWh</view>
      </view>
      <view v-if="displaySlots.length === 0" class="td-muted">暂无电价档位，请点击「编辑新版本」配置。</view>
    </view>

    <view v-if="editing" class="td-card">
      <view class="sec__title">默认预付金额</view>
      <view class="field">
        <text class="field__label">预付（元）</text>
        <input v-model="prepayYuan" class="field__input" type="digit" placeholder="如 30.00" />
      </view>

      <view class="sec__title sec__title--gap">档位编辑</view>
      <view v-for="(slot, index) in draftSlots" :key="index" class="edit">
        <view class="edit__row">
          <input v-model="slot.code" class="edit__code" placeholder="编码" />
          <input v-model="slot.label" class="edit__label" placeholder="档位名称" />
          <text class="link link--warn" @tap="removeSlot(index)">删除</text>
        </view>
        <view class="edit__row">
          <input v-model="slot.start" class="edit__time" placeholder="00:00" />
          <text class="edit__sep">→</text>
          <input v-model="slot.end" class="edit__time" placeholder="23:59" />
          <input v-model="slot.priceYuan" class="edit__price" type="digit" placeholder="单价(元)" />
        </view>
      </view>
      <view class="td-btn td-btn--ghost add__btn" @tap="addSlot">+ 新增档位</view>

      <view v-if="validationError" class="err">{{ validationError }}</view>

      <view class="modal__actions">
        <view class="td-btn td-btn--ghost modal__btn" @tap="cancelEdit">取消</view>
        <view class="td-btn modal__btn" :class="{ 'td-btn--disabled': saving }" @tap="save">发布新版本</view>
      </view>
    </view>

    <view v-if="loading" class="td-muted page__tip">加载中…</view>
    <view v-if="errorText" class="td-muted page__tip">{{ errorText }}</view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import { fetchTariff, updateTariff } from '../../../api/admin';
import { uniBridge } from '../../../api/client';
import { fenToYuan, yuanText } from '../../../utils/format';
import { findCurrentSlot, slotRangeText } from '../../../utils/tariff';
import { validateTariffSlotsCoverage, type TariffSlot, type UpdateTariffRequest } from '@tdcharge/shared';

interface DraftSlot {
  code: string;
  label: string;
  start: string;
  end: string;
  priceYuan: string;
}

const loading = ref(false);
const saving = ref(false);
const errorText = ref('');
const editing = ref(false);

const activeSlots = ref<TariffSlot[]>([]);
const defaultPrepayFen = ref(3000);
const versionNo = ref<number | null>(null);

const draftSlots = ref<DraftSlot[]>([]);
const prepayYuan = ref('30.00');
const validationError = ref('');
const nowCode = ref('');

const current = computed(() => (versionNo.value === null ? null : { versionNo: versionNo.value }));

const displaySlots = computed<TariffSlot[]>(() => {
  if (!editing.value) return activeSlots.value;
  return draftSlots.value.map((slot) => ({
    code: slot.code,
    label: slot.label,
    start: slot.start,
    end: slot.end,
    priceFen: yuanToFen(slot.priceYuan),
  }));
});

onShow(() => {
  void load();
});

async function load(): Promise<void> {
  loading.value = true;
  errorText.value = '';
  try {
    const result = await fetchTariff();
    const active = result.active;
    activeSlots.value = active ? active.timeSlots : [];
    defaultPrepayFen.value = active ? active.defaultPrepayFen : 3000;
    versionNo.value = active ? active.versionNo : null;
    syncPreview();
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : '电价配置加载失败';
  } finally {
    loading.value = false;
  }
}

function syncPreview(): void {
  const slot = findCurrentSlot(activeSlots.value);
  nowCode.value = slot ? slot.code : '';
}

function startEdit(): void {
  draftSlots.value = activeSlots.value.map((slot) => ({
    code: slot.code,
    label: slot.label,
    start: slot.start,
    end: slot.end,
    priceYuan: fenToYuan(slot.priceFen),
  }));
  prepayYuan.value = fenToYuan(defaultPrepayFen.value);
  validationError.value = '';
  editing.value = true;
}

function cancelEdit(): void {
  editing.value = false;
  validationError.value = '';
}

function addSlot(): void {
  draftSlots.value.push({ code: '', label: '', start: '00:00', end: '23:59', priceYuan: '0.00' });
}

function removeSlot(index: number): void {
  draftSlots.value.splice(index, 1);
}

function save(): void {
  if (saving.value) return;
  const prepayFen = yuanToFen(prepayYuan.value);
  if (prepayFen < 100 || prepayFen > 50000) {
    validationError.value = '默认预付金额需在 1.00 ~ 500.00 元之间';
    return;
  }
  const slots: TariffSlot[] = [];
  for (let i = 0; i < draftSlots.value.length; i++) {
    const slot = draftSlots.value[i];
    if (!slot) continue;
    if (!slot.code.trim() || !slot.label.trim()) {
      validationError.value = `第 ${i + 1} 行：档位编码与名称不能为空`;
      return;
    }
    const priceFen = yuanToFen(slot.priceYuan);
    if (priceFen < 0 || priceFen > 10000) {
      validationError.value = `第 ${i + 1} 行：单价需在 0 ~ 100 元/kWh 之间`;
      return;
    }
    slots.push({
      code: slot.code.trim(),
      label: slot.label.trim(),
      start: slot.start.trim(),
      end: slot.end.trim(),
      priceFen,
    });
  }
  const coverage = validateTariffSlotsCoverage(slots);
  if (!coverage.ok) {
    validationError.value = coverage.error ?? '时段覆盖校验未通过';
    return;
  }
  validationError.value = '';
  const body: UpdateTariffRequest = { defaultPrepayFen: prepayFen, timeSlots: slots };
  uniBridge().showModal({
    title: '发布确认',
    content: '新版本发布后将立即对新订单生效，确认发布？',
    confirmText: '确认发布',
    cancelText: '取消',
    confirmColor: '#0B6E4F',
    success: (res) => {
      if (res.confirm) void doSave(body);
    },
  });
}

async function doSave(body: UpdateTariffRequest): Promise<void> {
  saving.value = true;
  try {
    await updateTariff(body);
    uniBridge().showToast({ title: '新版本已生效', icon: 'success' });
    editing.value = false;
    await load();
  } catch (error) {
    validationError.value = error instanceof Error ? error.message : '发布失败';
  } finally {
    saving.value = false;
  }
}

function yuanToFen(yuan: string): number {
  const value = Number(yuan);
  return Number.isFinite(value) ? Math.round(value * 100) : 0;
}
</script>

<style scoped>
.tf {
  padding: 12rpx 0 60rpx;
}

.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}

.head__title {
  font-size: 34rpx;
  font-weight: 700;
}

.head__hint {
  margin-top: 16rpx;
  line-height: 1.5;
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

.tools {
  display: flex;
  gap: 20rpx;
  margin-top: 28rpx;
  padding-top: 24rpx;
  border-top: 2rpx solid var(--td-line);
}

.tools__btn {
  flex: 1;
  height: 80rpx;
  line-height: 80rpx;
  font-size: 28rpx;
}

.sec__title {
  font-size: 30rpx;
  font-weight: 700;
  margin-bottom: 20rpx;
}

.sec__title--gap {
  margin-top: 32rpx;
  padding-top: 24rpx;
  border-top: 2rpx solid var(--td-line);
}

.slot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20rpx 0;
  border-bottom: 2rpx solid var(--td-line);
}

.slot--now {
  background: var(--td-green-light);
  border-radius: 12rpx;
  padding-left: 16rpx;
  padding-right: 16rpx;
}

.slot__name {
  font-size: 30rpx;
  font-weight: 600;
}

.slot__code {
  margin-left: 12rpx;
  font-size: 22rpx;
  color: var(--td-muted);
}

.tag {
  margin-left: 12rpx;
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
  background: var(--td-green);
  color: #ffffff;
  font-size: 20rpx;
}

.slot__price {
  font-size: 28rpx;
  font-weight: 600;
  color: var(--td-green);
}

.field {
  display: flex;
  align-items: center;
}

.field__label {
  width: 160rpx;
  font-size: 28rpx;
  color: var(--td-muted);
}

.field__input {
  flex: 1;
  height: 76rpx;
  padding: 0 20rpx;
  border: 2rpx solid var(--td-line);
  border-radius: 14rpx;
  font-size: 28rpx;
}

.edit {
  padding: 20rpx 0;
  border-bottom: 2rpx solid var(--td-line);
}

.edit__row {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.edit__row + .edit__row {
  margin-top: 16rpx;
}

.edit__code {
  width: 140rpx;
  height: 72rpx;
  padding: 0 16rpx;
  border: 2rpx solid var(--td-line);
  border-radius: 12rpx;
  font-size: 26rpx;
}

.edit__label {
  flex: 1;
  height: 72rpx;
  padding: 0 16rpx;
  border: 2rpx solid var(--td-line);
  border-radius: 12rpx;
  font-size: 26rpx;
}

.edit__time {
  width: 150rpx;
  height: 72rpx;
  text-align: center;
  padding: 0 12rpx;
  border: 2rpx solid var(--td-line);
  border-radius: 12rpx;
  font-size: 26rpx;
}

.edit__sep {
  color: var(--td-muted);
}

.edit__price {
  flex: 1;
  height: 72rpx;
  padding: 0 16rpx;
  border: 2rpx solid var(--td-line);
  border-radius: 12rpx;
  font-size: 26rpx;
}

.link {
  color: var(--td-green);
  font-size: 26rpx;
  font-weight: 600;
}

.link--warn {
  color: var(--td-warn);
}

.add__btn {
  margin-top: 24rpx;
}

.err {
  margin-top: 24rpx;
  padding: 20rpx;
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

.page__tip {
  text-align: center;
  margin-top: 24rpx;
}
</style>
