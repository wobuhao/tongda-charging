<template>
  <div class="td-page">
    <div class="td-page__head">
      <div>
        <h2 class="td-page__title">系统操作日志</h2>
        <p class="td-page__desc">
          全链路记录后台登录、应急拉合闸、分时调价、白名单维护、外来访客授权及角色权限变更，支持变更前后 JSON 溯源对比。
        </p>
      </div>
      <el-button type="primary" :loading="loading" @click="load">刷新日志</el-button>
    </div>

    <div class="td-kpi-grid">
      <div class="td-kpi">
        <div class="td-kpi__label"><span>当前日志记录</span></div>
        <div class="td-kpi__value td-mono">{{ items.length }}<span class="td-kpi__unit">条</span></div>
        <div class="td-kpi__foot"><span>持久化存储于 system_audit_logs</span></div>
      </div>
      <div class="td-kpi td-kpi--warn">
        <div class="td-kpi__label"><span>应急控制 / 退差核销</span></div>
        <div class="td-kpi__value td-mono">{{ highRiskCount }}<span class="td-kpi__unit">次</span></div>
        <div class="td-kpi__foot"><span>高危设备控制与手工核销留痕</span></div>
      </div>
      <div class="td-kpi td-kpi--solar">
        <div class="td-kpi__label"><span>权限 / 电价 / 访客变更</span></div>
        <div class="td-kpi__value td-mono">{{ configCount }}<span class="td-kpi__unit">次</span></div>
        <div class="td-kpi__foot"><span>RBAC、调价与访客策略修改</span></div>
      </div>
      <div class="td-kpi td-kpi--grid">
        <div class="td-kpi__label"><span>后台登录记录</span></div>
        <div class="td-kpi__value td-mono">{{ loginCount }}<span class="td-kpi__unit">次</span></div>
        <div class="td-kpi__foot"><span>记录账号与客户端 IP</span></div>
      </div>
    </div>

    <div class="td-panel">
      <div class="td-toolbar">
        <el-select
          v-model="actionType"
          placeholder="全部操作类型"
          clearable
          style="width: 190px"
          @change="load"
        >
          <el-option v-for="opt in actionOptions" :key="opt.value" :label="opt.label" :value="opt.value" />
        </el-select>
        <el-input
          v-model="keyword"
          placeholder="搜索操作人、账号、目标对象或详情..."
          clearable
          style="width: 280px"
          @keyup.enter="load"
          @clear="load"
        />
        <el-button type="primary" plain @click="load">查询</el-button>
      </div>

      <el-table :data="items" v-loading="loading" stripe>
        <el-table-column label="时间" width="175">
          <template #default="{ row }">
            <span class="td-mono">{{ formatDateTime(row.createdAt) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作人" min-width="150">
          <template #default="{ row }">
            <div style="font-weight: 700">{{ row.operatorName }}</div>
            <div class="td-mono" style="font-size: 11.5px; color: var(--td-muted)">{{ row.operatorAccount }}</div>
          </template>
        </el-table-column>
        <el-table-column label="操作类型" width="145">
          <template #default="{ row }">
            <el-tag :type="actionTagType(row.actionType)">{{ actionLabel(row.actionType) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="targetId" label="目标对象" min-width="150">
          <template #default="{ row }">
            <span class="td-mono">{{ row.targetId }}</span>
          </template>
        </el-table-column>
        <el-table-column label="变更摘要" min-width="240" show-overflow-tooltip>
          <template #default="{ row }">
            <span class="summary-snippet td-mono">{{ summarize(row.afterJson) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="来源 IP" width="130">
          <template #default="{ row }">
            <span class="td-mono">{{ row.clientIp || '-' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="详情" width="90" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openDetail(row)">查看</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-drawer v-model="drawerVisible" title="审计日志详情" size="520px" append-to-body>
      <div v-if="activeLog" class="audit-detail">
        <div class="detail-meta">
          <div class="detail-row"><span>日志编号</span><strong class="td-mono">#{{ activeLog.id }}</strong></div>
          <div class="detail-row"><span>操作时间</span><strong class="td-mono">{{ formatDateTime(activeLog.createdAt) }}</strong></div>
          <div class="detail-row"><span>操作人</span><strong>{{ activeLog.operatorName }}（{{ activeLog.operatorAccount }}）</strong></div>
          <div class="detail-row"><span>动作类型</span><strong>{{ actionLabel(activeLog.actionType) }}</strong></div>
          <div class="detail-row"><span>目标对象</span><strong class="td-mono">{{ activeLog.targetId }}</strong></div>
          <div class="detail-row"><span>客户端 IP</span><strong class="td-mono">{{ activeLog.clientIp || '-' }}</strong></div>
        </div>

        <div class="json-block">
          <div class="json-block__title">变更前快照（before_json）</div>
          <pre class="td-mono">{{ prettyJson(activeLog.beforeJson) }}</pre>
        </div>

        <div class="json-block">
          <div class="json-block__title">变更后快照（after_json）</div>
          <pre class="td-mono">{{ prettyJson(activeLog.afterJson) }}</pre>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { ElMessage } from 'element-plus';
import type { AuditLogDto } from '@tdcharge/shared';
import { fetchAuditLogs } from '../api/admin';
import { formatDateTime } from '../utils/format';

const actionOptions = [
  { value: 'ADMIN_LOGIN', label: '后台登录' },
  { value: 'EMERGENCY_SWITCH', label: '应急拉合闸' },
  { value: 'TARIFF_UPDATE', label: '分时电价变更' },
  { value: 'WHITELIST_CHANGE', label: '白名单维护' },
  { value: 'DEPT_CHANGE', label: '部门管理变更' },
  { value: 'VISITOR_CONFIG', label: '访客策略配置' },
  { value: 'VISITOR_PASS', label: '访客通行码' },
  { value: 'RBAC_UPDATE', label: '角色权限变更' },
  { value: 'MANUAL_REFUND', label: '异常单核销' },
  { value: 'BREAKER_REPLACE', label: '断路器更换' },
];

const items = ref<AuditLogDto[]>([]);
const loading = ref(false);
const actionType = ref('');
const keyword = ref('');
const drawerVisible = ref(false);
const activeLog = ref<AuditLogDto | null>(null);

const highRiskCount = computed(
  () => items.value.filter((i) => i.actionType === 'EMERGENCY_SWITCH' || i.actionType === 'MANUAL_REFUND').length
);
const configCount = computed(
  () =>
    items.value.filter((i) =>
      ['RBAC_UPDATE', 'TARIFF_UPDATE', 'VISITOR_CONFIG', 'VISITOR_PASS'].includes(i.actionType)
    ).length
);
const loginCount = computed(() => items.value.filter((i) => i.actionType === 'ADMIN_LOGIN').length);

async function load(): Promise<void> {
  loading.value = true;
  try {
    const res = await fetchAuditLogs({
      actionType: actionType.value || undefined,
      keyword: keyword.value.trim() || undefined,
      limit: 150,
    });
    items.value = res.items;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '操作日志加载失败');
  } finally {
    loading.value = false;
  }
}

function openDetail(row: AuditLogDto): void {
  activeLog.value = row;
  drawerVisible.value = true;
}

function actionLabel(type: string): string {
  return actionOptions.find((o) => o.value === type)?.label ?? type;
}

function actionTagType(type: string): 'danger' | 'warning' | 'success' | 'info' {
  if (type === 'EMERGENCY_SWITCH' || type === 'MANUAL_REFUND') return 'danger';
  if (type === 'RBAC_UPDATE' || type === 'TARIFF_UPDATE') return 'warning';
  if (type === 'VISITOR_CONFIG' || type === 'VISITOR_PASS' || type === 'WHITELIST_CHANGE') return 'success';
  return 'info';
}

function summarize(data: unknown): string {
  if (!data) return '-';
  const raw = JSON.stringify(data);
  return raw.length > 90 ? `${raw.slice(0, 90)}…` : raw;
}

function prettyJson(data: unknown): string {
  if (data === null || data === undefined) return 'null';
  return JSON.stringify(data, null, 2);
}

void load();
</script>

<style scoped>
.summary-snippet {
  font-size: 12px;
  color: var(--td-muted);
}

.detail-meta {
  background: #f6faf8;
  border: 1px solid var(--td-line-soft);
  border-radius: 12px;
  padding: 14px 16px;
  margin-bottom: 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.detail-row {
  display: flex;
  justify-content: space-between;
  font-size: 13px;
}

.detail-row span {
  color: var(--td-muted);
}

.json-block {
  margin-bottom: 16px;
}

.json-block__title {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--td-ink-2);
  margin-bottom: 6px;
}

.json-block pre {
  margin: 0;
  padding: 12px 14px;
  border-radius: 10px;
  background: #0b1f18;
  color: #a7f3d0;
  font-size: 12px;
  overflow-x: auto;
  line-height: 1.55;
}
</style>
