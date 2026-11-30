<template>
  <view class="rp">
    <view class="td-card">
      <view class="head__title">财务对账报表</view>
      <view class="td-muted head__hint">按自然月统计员工充电次数、光伏/市电电量、预付与实扣电费、原路退差及表底核验摘要。</view>

      <view class="range">
        <picker mode="date" fields="month" :value="startMonth" @change="onStartChange">
          <view class="range__box">
            <text class="td-muted">起始月</text>
            <text class="range__value">{{ startMonth }}</text>
          </view>
        </picker>
        <text class="range__sep">→</text>
        <picker mode="date" fields="month" :value="endMonth" @change="onEndChange">
          <view class="range__box">
            <text class="td-muted">结束月</text>
            <text class="range__value">{{ endMonth }}</text>
          </view>
        </picker>
      </view>

      <view class="tools">
        <view class="td-btn td-btn--ghost tools__btn" @tap="preview">生成预览</view>
        <view class="td-btn td-btn--ghost tools__btn" @tap="pickDownload">下载 / 转发</view>
      </view>
    </view>

    <view v-if="rows.length > 0" class="td-card">
      <view class="sec__title">汇总（{{ rows.length }} 名员工）</view>
      <view class="sum">
        <view class="sum__cell">
          <text class="td-muted">充电次数</text>
          <text class="sum__value">{{ totalChargeCount }}</text>
        </view>
        <view class="sum__cell">
          <text class="td-muted">光伏电量</text>
          <text class="sum__value sum__value--pv">{{ totalPvKwh }} kWh</text>
        </view>
        <view class="sum__cell">
          <text class="td-muted">实扣电费</text>
          <text class="sum__value">{{ yuanText(totalActualFen) }}</text>
        </view>
        <view class="sum__cell">
          <text class="td-muted">原路退差</text>
          <text class="sum__value">{{ yuanText(totalRefundFen) }}</text>
        </view>
      </view>
    </view>

    <view v-for="row in rows" :key="row.empNo" class="td-card emp">
      <view class="emp__top">
        <view>
          <view class="emp__name">{{ row.empName }}</view>
          <view class="td-muted">{{ row.empNo }} · {{ row.deptName || '未填写部门' }}</view>
        </view>
        <view class="pill pill--pv">{{ row.chargeCount }} 次</view>
      </view>
      <view class="emp__grid">
        <view class="cell">
          <text class="td-muted">光伏 / 市电</text>
          <text class="cell__value">{{ row.pvKwh }} / {{ row.gridKwh }} kWh</text>
        </view>
        <view class="cell">
          <text class="td-muted">预付 / 实扣</text>
          <text class="cell__value">{{ yuanText(row.prepayTotalFen) }} / {{ yuanText(row.actualTotalFen) }}</text>
        </view>
        <view class="cell">
          <text class="td-muted">退差</text>
          <text class="cell__value">{{ yuanText(row.refundTotalFen) }}</text>
        </view>
        <view class="cell">
          <text class="td-muted">表底核验</text>
          <text class="cell__value" :class="row.meterAbnormalOrders > 0 ? 'cell__value--warn' : ''">
            {{ row.meterCheckedOrders }} 单 / 异常 {{ row.meterAbnormalOrders }}
          </text>
        </view>
      </view>
    </view>

    <view v-if="!loading && previewed && rows.length === 0" class="td-card">
      <view class="td-muted">所选月份区间内暂无充电结算数据。</view>
    </view>
    <view v-if="loading" class="td-muted page__tip">加载中…</view>
    <view v-if="errorText" class="td-muted page__tip">{{ errorText }}</view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import { fetchMonthlyReport, reportDownloadUrl, type MonthlyReportRowDto } from '../../../api/admin';
import { getToken, uniBridge } from '../../../api/client';
import { yuanText } from '../../../utils/format';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const startMonth = ref(currentMonth(-5));
const endMonth = ref(currentMonth(0));
const rows = ref<MonthlyReportRowDto[]>([]);
const loading = ref(false);
const previewed = ref(false);
const errorText = ref('');

const totalChargeCount = computed(() => rows.value.reduce((sum, r) => sum + r.chargeCount, 0));
const totalActualFen = computed(() => rows.value.reduce((sum, r) => sum + r.actualTotalFen, 0));
const totalRefundFen = computed(() => rows.value.reduce((sum, r) => sum + r.refundTotalFen, 0));
const totalPvKwh = computed(() => sumKwh(rows.value.map((r) => r.pvKwh)));

onShow(() => {
  void preview();
});

function currentMonth(offset: number): string {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function sumKwh(values: string[]): string {
  const total = values.reduce((sum, v) => sum + Number(v), 0);
  return total.toFixed(3);
}

function onStartChange(e: { detail: { value: string } }): void {
  startMonth.value = e.detail.value;
  void preview();
}

function onEndChange(e: { detail: { value: string } }): void {
  endMonth.value = e.detail.value;
  void preview();
}

async function preview(): Promise<void> {
  if (!MONTH_RE.test(startMonth.value) || !MONTH_RE.test(endMonth.value)) {
    errorText.value = '月份格式需为 YYYY-MM';
    return;
  }
  if (startMonth.value > endMonth.value) {
    errorText.value = '起始月不能晚于结束月';
    rows.value = [];
    return;
  }
  loading.value = true;
  errorText.value = '';
  try {
    const result = await fetchMonthlyReport(startMonth.value, endMonth.value);
    rows.value = result.items;
    previewed.value = true;
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : '报表生成失败';
  } finally {
    loading.value = false;
  }
}

function pickDownload(): void {
  uniBridge().showActionSheet({
    itemList: ['下载 Excel（.xlsx）', '下载 CSV（.csv）'],
    success: (res) => {
      const format = res.tapIndex === 1 ? 'csv' : 'xlsx';
      void download(format);
    },
  });
}

function download(format: 'csv' | 'xlsx'): void {
  const token = getToken();
  uniBridge().downloadFile({
    url: reportDownloadUrl(format, startMonth.value, endMonth.value),
    header: token ? { Authorization: `Bearer ${token}` } : undefined,
    success: (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        uniBridge().showToast({ title: '下载失败，请重新登录后重试', icon: 'none' });
        return;
      }
      uniBridge().openDocument({
        filePath: res.tempFilePath,
        fileType: format,
        showMenu: true,
        fail: (err) =>
          uniBridge().showToast({ title: err.errMsg ?? '文件打开失败', icon: 'none' }),
      });
    },
    fail: (err) => uniBridge().showToast({ title: err.errMsg ?? '下载失败', icon: 'none' }),
  });
}
</script>

<style scoped>
.rp {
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

.range {
  display: flex;
  align-items: center;
  gap: 16rpx;
  margin-top: 28rpx;
}

.range__box {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  padding: 18rpx 24rpx;
  border: 2rpx solid var(--td-line);
  border-radius: 14rpx;
}

.range__value {
  font-size: 30rpx;
  font-weight: 600;
}

.range__sep {
  color: var(--td-muted);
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

.sum {
  display: flex;
  flex-wrap: wrap;
}

.sum__cell {
  width: 50%;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  padding: 14rpx 0;
}

.sum__value {
  font-size: 30rpx;
  font-weight: 700;
}

.sum__value--pv {
  color: var(--td-green);
}

.emp__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}

.emp__name {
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

.emp__grid {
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

.cell__value--warn {
  color: var(--td-warn);
}

.page__tip {
  text-align: center;
  margin-top: 24rpx;
}
</style>
