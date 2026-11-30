<template>
  <div class="td-page">
    <h2 class="td-page__title">设备大盘</h2>
    <p class="td-page__desc">
      方案 A · USR-DR512 4G 网关（多从站 01~04）实时状态。应急拉合闸需二次确认并记录审计日志。
    </p>

    <div class="td-toolbar">
      <el-button type="primary" :loading="loading" @click="load">刷新</el-button>
      <el-tag type="success">在线 {{ onlineCount }}</el-tag>
      <el-tag>充电中 {{ chargingCount }}</el-tag>
      <el-tag type="danger">故障 {{ faultCount }}</el-tag>
      <el-tag type="info">离线 {{ offlineCount }}</el-tag>
      <el-switch v-model="autoRefresh" active-text="10s 自动刷新" @change="toggleAutoRefresh" />
    </div>

    <div class="td-panel">
      <el-table :data="items" v-loading="loading" stripe>
        <el-table-column prop="chargerName" label="充电桩" min-width="140" />
        <el-table-column prop="chargerCode" label="桩编号" min-width="120" />
        <el-table-column prop="endpointSn" label="网关 SN" min-width="150" />
        <el-table-column prop="modbusSlaveId" label="从站" width="80" />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="opStatusTag(row.opStatus)">{{ opStatusText(row.opStatus) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="断路器" width="100">
          <template #default="{ row }">
            <span :class="row.relayState === 'CLOSED' ? 'td-pv' : 'td-warn'">{{ relayText(row.relayState) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="实时功率" width="110">
          <template #default="{ row }">{{ powerText(row.lastPowerW) }}</template>
        </el-table-column>
        <el-table-column label="累计电量" width="120">
          <template #default="{ row }">{{ row.lastTotalKwh }} kWh</template>
        </el-table-column>
        <el-table-column label="心跳" min-width="150">
          <template #default="{ row }">{{ row.isOnline ? formatDateTime(row.lastSeenAt) : '离线' }}</template>
        </el-table-column>
        <el-table-column label="操作" width="180" fixed="right">
          <template #default="{ row }">
            <el-button link type="danger" @click="askSwitch(row, 'RELAY_OPEN')">应急分闸</el-button>
            <el-button link type="primary" @click="askSwitch(row, 'RELAY_CLOSE')">应急合闸</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="dialogVisible" :title="dialogTitle" width="480px">
      <p class="dialog__hint">该操作将立即通过 4G 下发指令并记录审计日志，请填写操作原因。</p>
      <el-input
        v-model="reason"
        type="textarea"
        :rows="3"
        maxlength="120"
        show-word-limit
        placeholder="请输入操作原因（至少 2 个字符）"
      />
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="confirmSwitch">确认下发</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { emergencySwitch, fetchAdminChargers, type AdminChargerDto } from '../api/admin';
import { formatDateTime, powerText } from '../utils/format';
import type { ChargerOpStatus, RelayState } from '@tdcharge/shared';

const items = ref<AdminChargerDto[]>([]);
const loading = ref(false);
const submitting = ref(false);
const autoRefresh = ref(true);

const dialogVisible = ref(false);
const reason = ref('');
const target = ref<{ charger: AdminChargerDto; action: 'RELAY_OPEN' | 'RELAY_CLOSE' } | null>(null);

let timer: ReturnType<typeof setInterval> | null = null;

const onlineCount = computed(() => items.value.filter((it) => it.isOnline).length);
const chargingCount = computed(() => items.value.filter((it) => it.opStatus === 'CHARGING').length);
const faultCount = computed(() => items.value.filter((it) => it.opStatus === 'FAULT').length);
const offlineCount = computed(() => items.value.filter((it) => !it.isOnline).length);

const dialogTitle = computed(() => {
  const current = target.value;
  if (!current) return '应急操作';
  const verb = current.action === 'RELAY_OPEN' ? '应急分闸' : '应急合闸';
  return `${verb} · ${current.charger.chargerName}`;
});

async function load(): Promise<void> {
  if (loading.value) return;
  loading.value = true;
  try {
    const result = await fetchAdminChargers();
    items.value = result.items;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '设备状态加载失败');
  } finally {
    loading.value = false;
  }
}

function toggleAutoRefresh(value: boolean): void {
  if (value) startTimer();
  else stopTimer();
}

function startTimer(): void {
  stopTimer();
  timer = setInterval(() => void load(), 10_000);
}

function stopTimer(): void {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

function askSwitch(charger: AdminChargerDto, action: 'RELAY_OPEN' | 'RELAY_CLOSE'): void {
  if (action === 'RELAY_OPEN' && charger.relayState === 'CLOSED') {
    ElMessage.info('断路器已是分闸状态');
    return;
  }
  target.value = { charger, action };
  reason.value = '';
  dialogVisible.value = true;
}

async function confirmSwitch(): Promise<void> {
  const current = target.value;
  if (!current || submitting.value) return;
  const text = reason.value.trim();
  if (text.length < 2) {
    ElMessage.warning('操作原因至少 2 个字符');
    return;
  }
  try {
    await ElMessageBox.confirm(
      `确认对 ${current.charger.chargerName}（${current.charger.chargerCode}）执行${
        current.action === 'RELAY_OPEN' ? '分闸断电' : '合闸通电'
      }？`,
      '二次确认',
      { type: 'warning', confirmButtonText: '确认执行', cancelButtonText: '再想想' }
    );
  } catch {
    return;
  }
  submitting.value = true;
  try {
    await emergencySwitch({ chargerId: current.charger.id, action: current.action, reason: text });
    ElMessage.success('指令已下发');
    dialogVisible.value = false;
    await load();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '指令下发失败');
  } finally {
    submitting.value = false;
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

function opStatusTag(status: ChargerOpStatus): 'success' | 'warning' | 'danger' | 'info' {
  if (status === 'CHARGING') return 'success';
  if (status === 'FAULT') return 'danger';
  if (status === 'OFFLINE') return 'info';
  return 'warning';
}

function relayText(state: RelayState): string {
  const map: Record<RelayState, string> = { OPEN: '已分闸', CLOSED: '已合闸', UNKNOWN: '未知' };
  return map[state];
}

load();
startTimer();
onUnmounted(stopTimer);
</script>

<style scoped>
.dialog__hint {
  color: var(--td-muted);
  line-height: 1.6;
  margin: 0 0 12px;
}
</style>
