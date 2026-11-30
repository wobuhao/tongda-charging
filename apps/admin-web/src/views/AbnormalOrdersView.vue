<template>
  <div class="td-page">
    <h2 class="td-page__title">异常单核销</h2>
    <p class="td-page__desc">
      掉电 / 通信中断导致未能回传结束表底的挂起订单，需人工补录真实结束表底后由后端闭环结算并原路退差。
    </p>

    <div class="td-panel">
      <div class="td-toolbar">
        <el-button type="primary" :loading="loading" @click="load">刷新</el-button>
        <el-tag type="warning">待核销 {{ items.length }}</el-tag>
      </div>

      <el-table :data="items" v-loading="loading" stripe>
        <el-table-column prop="orderNo" label="订单号" min-width="170" />
        <el-table-column prop="chargerName" label="充电桩" min-width="130" />
        <el-table-column prop="chargerCode" label="桩编号" width="120" />
        <el-table-column label="员工" min-width="150">
          <template #default="{ row }">{{ row.empName }}（{{ row.empNo }}）</template>
        </el-table-column>
        <el-table-column label="预付" width="100">
          <template #default="{ row }">{{ yuanText(row.prepayAmountFen) }}</template>
        </el-table-column>
        <el-table-column label="起始表底" width="120">
          <template #default="{ row }">{{ row.startKwh ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="最后上报" width="120">
          <template #default="{ row }">{{ row.lastReportedKwh ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="挂起时间" min-width="150">
          <template #default="{ row }">{{ formatDateTime(row.suspendedAt) }}</template>
        </el-table-column>
        <el-table-column prop="reason" label="挂起原因" min-width="160" />
        <el-table-column label="操作" width="120" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openSettle(row)">补录核销</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="settleVisible" :title="`核销 ${settling?.orderNo ?? ''}`" width="520px" append-to-body align-center>
      <el-form label-width="100px">
        <el-form-item label="结束表底">
          <el-input v-model="endKwh" placeholder="如 128.456" />
        </el-form-item>
        <el-form-item label="核销备注">
          <el-input v-model="remark" type="textarea" :rows="3" maxlength="200" placeholder="如：现场抄表核对，表底 128.456" />
        </el-form-item>
      </el-form>
      <el-alert v-if="validationError" type="error" :closable="false" :title="validationError" show-icon />
      <template #footer>
        <el-button @click="settleVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submit">确认核销</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { fetchAbnormalOrders, settleAbnormalOrder, type AbnormalOrderDto } from '../api/admin';
import { formatDateTime, yuanText } from '../utils/format';

const items = ref<AbnormalOrderDto[]>([]);
const loading = ref(false);
const saving = ref(false);

const settleVisible = ref(false);
const settling = ref<AbnormalOrderDto | null>(null);
const endKwh = ref('');
const remark = ref('');
const validationError = ref('');

async function load(): Promise<void> {
  loading.value = true;
  try {
    const result = await fetchAbnormalOrders();
    items.value = result.items;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '异常单加载失败');
  } finally {
    loading.value = false;
  }
}

function openSettle(row: AbnormalOrderDto): void {
  settling.value = row;
  endKwh.value = row.lastReportedKwh ?? '';
  remark.value = '';
  validationError.value = '';
  settleVisible.value = true;
}

async function submit(): Promise<void> {
  const current = settling.value;
  if (!current || saving.value) return;
  const value = Number(endKwh.value);
  if (!Number.isFinite(value) || value < 0) {
    validationError.value = '请填写有效的结束表底';
    return;
  }
  const start = current.startKwh === null ? null : Number(current.startKwh);
  if (start !== null && Number.isFinite(start) && value < start) {
    validationError.value = `结束表底不得小于起始表底 ${current.startKwh}`;
    return;
  }
  if (remark.value.trim().length < 2) {
    validationError.value = '请填写核销备注（至少 2 个字符）';
    return;
  }
  validationError.value = '';

  try {
    await ElMessageBox.confirm(
      `确认核销 ${current.orderNo}？核销后系统将按实际电量结算并原路退差。`,
      '二次确认',
      { type: 'warning', confirmButtonText: '确认核销', cancelButtonText: '取消' }
    );
  } catch {
    return;
  }

  saving.value = true;
  try {
    const result = await settleAbnormalOrder(current.orderNo, value.toFixed(3), remark.value.trim());
    ElMessage.success(`订单 ${result.orderNo} 已结算，原路退差 ${yuanText(result.refundAmountFen)}`);
    settleVisible.value = false;
    await load();
  } catch (error) {
    validationError.value = error instanceof Error ? error.message : '核销失败';
  } finally {
    saving.value = false;
  }
}

load();
</script>
