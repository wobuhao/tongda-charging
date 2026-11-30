<template>
  <div class="td-page">
    <h2 class="td-page__title">月结报表</h2>
    <p class="td-page__desc">
      按自然月统计员工充电次数、光伏 / 市电电量、预付与实扣电费、原路退差及表底核验摘要；可导出 Excel / CSV 对账单。
    </p>

    <div class="td-panel">
      <div class="td-toolbar">
        <span>起始月</span>
        <el-date-picker v-model="startMonth" type="month" value-format="YYYY-MM" style="width: 160px" />
        <span>→</span>
        <span>结束月</span>
        <el-date-picker v-model="endMonth" type="month" value-format="YYYY-MM" style="width: 160px" />
        <el-button type="primary" :loading="loading" @click="preview">生成预览</el-button>
        <el-button :disabled="rows.length === 0" @click="download('xlsx')">下载 Excel</el-button>
        <el-button :disabled="rows.length === 0" @click="download('csv')">下载 CSV</el-button>
      </div>

      <div class="td-toolbar">
        <el-tag>员工数 {{ rows.length }}</el-tag>
        <el-tag>充电次数 {{ totalChargeCount }}</el-tag>
        <el-tag type="success">光伏电量 {{ totalPvKwh }} kWh</el-tag>
        <el-tag>实扣电费 {{ yuanText(totalActualFen) }}</el-tag>
        <el-tag>原路退差 {{ yuanText(totalRefundFen) }}</el-tag>
      </div>

      <el-table :data="rows" v-loading="loading" stripe show-summary>
        <el-table-column prop="empName" label="员工姓名" min-width="110" />
        <el-table-column prop="empNo" label="工号" width="110" />
        <el-table-column prop="deptName" label="部门" min-width="130" />
        <el-table-column prop="chargeCount" label="充电次数" width="100" />
        <el-table-column prop="pvKwh" label="光伏(kWh)" width="120" />
        <el-table-column prop="gridKwh" label="市电(kWh)" width="120" />
        <el-table-column label="预付总额" width="120">
          <template #default="{ row }">{{ yuanText(row.prepayTotalFen) }}</template>
        </el-table-column>
        <el-table-column label="实扣电费" width="120">
          <template #default="{ row }">{{ yuanText(row.actualTotalFen) }}</template>
        </el-table-column>
        <el-table-column label="原路退差" width="120">
          <template #default="{ row }">{{ yuanText(row.refundTotalFen) }}</template>
        </el-table-column>
        <el-table-column label="表底核验摘要" min-width="170">
          <template #default="{ row }">
            <span :class="row.meterAbnormalOrders > 0 ? 'td-warn' : ''">
              核验 {{ row.meterCheckedOrders }} 单 / 异常 {{ row.meterAbnormalOrders }}
            </span>
          </template>
        </el-table-column>
      </el-table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { downloadMonthlyReport, fetchMonthlyReport, type MonthlyReportRowDto } from '../api/admin';
import { yuanText } from '../utils/format';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const startMonth = ref(currentMonth(-5));
const endMonth = ref(currentMonth(0));
const rows = ref<MonthlyReportRowDto[]>([]);
const loading = ref(false);

const totalChargeCount = computed(() => rows.value.reduce((sum, r) => sum + r.chargeCount, 0));
const totalActualFen = computed(() => rows.value.reduce((sum, r) => sum + r.actualTotalFen, 0));
const totalRefundFen = computed(() => rows.value.reduce((sum, r) => sum + r.refundTotalFen, 0));
const totalPvKwh = computed(() => rows.value.reduce((sum, r) => sum + Number(r.pvKwh), 0).toFixed(3));

function currentMonth(offset: number): string {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

async function preview(): Promise<void> {
  if (!MONTH_RE.test(startMonth.value) || !MONTH_RE.test(endMonth.value)) {
    ElMessage.warning('月份格式需为 YYYY-MM');
    return;
  }
  if (startMonth.value > endMonth.value) {
    ElMessage.warning('起始月不能晚于结束月');
    rows.value = [];
    return;
  }
  loading.value = true;
  try {
    const result = await fetchMonthlyReport(startMonth.value, endMonth.value);
    rows.value = result.items;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '报表生成失败');
  } finally {
    loading.value = false;
  }
}

async function download(format: 'csv' | 'xlsx'): Promise<void> {
  try {
    const blob = await downloadMonthlyReport(format, startMonth.value, endMonth.value);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `通达充电月结对账单_${startMonth.value}_${endMonth.value}.${format}`;
    anchor.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '下载失败');
  }
}

preview();
</script>
