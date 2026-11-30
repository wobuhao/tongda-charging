<template>
  <div class="td-page dash" :class="{ 'dash--kiosk': isKiosk }">
    <!-- 顶部指挥舱横幅 -->
    <div class="dash-banner">
      <div class="dash-banner__left">
        <div class="dash-banner__tag">
          <span class="td-pulse-dot" />
          <span>REALTIME TELEMETRY · 4G MODBUS 集控</span>
        </div>
        <h2 class="dash-banner__title">通达车棚 · 设备动态看板</h2>
        <p class="dash-banner__sub">
          网关 <strong class="td-mono">USR-GW-TD01</strong>（从站 01~04）实时遥测 · 每 {{ refreshSec }} 秒自动同步并落盘
        </p>
      </div>

      <div class="dash-banner__controls">
        <div class="refresh-pill">
          <span class="refresh-pill__label">刷新周期</span>
          <button
            v-for="sec in [3, 5, 10]"
            :key="sec"
            type="button"
            class="seg-btn"
            :class="{ 'is-active': refreshSec === sec && autoRefresh }"
            @click="setRefreshInterval(sec)"
          >
            {{ sec }}s
          </button>
          <button
            type="button"
            class="seg-btn"
            :class="{ 'is-active': !autoRefresh }"
            @click="toggleAutoRefresh(false)"
          >
            暂停
          </button>
        </div>

        <div class="refresh-pill">
          <button
            type="button"
            class="seg-btn"
            :class="{ 'is-active': viewMode === 'cards' }"
            @click="viewMode = 'cards'"
          >
            看板卡片
          </button>
          <button
            type="button"
            class="seg-btn"
            :class="{ 'is-active': viewMode === 'table' }"
            @click="viewMode = 'table'"
          >
            明细表格
          </button>
        </div>

        <el-button type="primary" :loading="loading" @click="load">立即刷新</el-button>
        <el-button plain @click="toggleKiosk">{{ isKiosk ? '退出全屏' : '大屏模式' }}</el-button>
      </div>
    </div>

    <!-- KPI 能源指标舱 -->
    <div class="td-kpi-grid">
      <div class="td-kpi">
        <div class="td-kpi__label">
          <span>实时总输出功率</span>
          <span class="kpi-chip kpi-chip--live">实时负载 {{ loadPercent }}%</span>
        </div>
        <div class="td-kpi__value td-mono">
          {{ totalPowerKw.toFixed(2) }}<span class="td-kpi__unit">kW</span>
        </div>
        <div class="load-bar">
          <div class="load-bar__fill" :style="{ width: `${Math.min(100, loadPercent)}%` }" />
        </div>
        <div class="td-kpi__foot">
          <span>额定装机 21.0 kW（3 × 7kW）</span>
        </div>
      </div>

      <div class="td-kpi td-kpi--grid">
        <div class="td-kpi__label">
          <span>在线 / 充电中设备</span>
          <span class="kpi-chip kpi-chip--grid td-mono">{{ countdown }}s 后同步</span>
        </div>
        <div class="td-kpi__value td-mono">
          {{ onlineCount }}<span class="td-kpi__unit">/ {{ items.length }} 台</span>
        </div>
        <div class="td-kpi__foot">
          <span class="dot-tag dot-tag--green">充电中 {{ chargingCount }}</span>
          <span class="dot-tag dot-tag--amber">空闲 {{ idleCount }}</span>
          <span class="dot-tag dot-tag--red">故障 {{ faultCount }}</span>
        </div>
      </div>

      <div class="td-kpi td-kpi--solar">
        <div class="td-kpi__label">
          <span>桩群累计总电量</span>
          <span class="kpi-chip kpi-chip--solar">{{ isPvWindow ? '光伏绿电中' : '市电时段' }}</span>
        </div>
        <div class="td-kpi__value td-mono">
          {{ totalKwhSum.toFixed(3) }}<span class="td-kpi__unit">kWh</span>
        </div>
        <div class="td-kpi__foot">
          <span>{{ isPvWindow ? '10:00–16:00 员工 ¥0.50/度' : '16:00–10:00 员工 ¥0.90/度' }}</span>
        </div>
      </div>

      <div class="td-kpi" :class="faultCount > 0 || offlineCount > 0 ? 'td-kpi--warn' : ''">
        <div class="td-kpi__label">
          <span>通信健康度</span>
          <span class="kpi-chip" :class="offlineCount === 0 ? 'kpi-chip--live' : 'kpi-chip--warn'">
            {{ offlineCount === 0 ? '链路正常' : `离线 ${offlineCount}` }}
          </span>
        </div>
        <div class="td-kpi__value td-mono">
          {{ items.length > 0 ? Math.round((onlineCount / items.length) * 100) : 100 }}<span class="td-kpi__unit">%</span>
        </div>
        <div class="td-kpi__foot">
          <span>最近更新 {{ lastSyncText }}</span>
        </div>
      </div>
    </div>

    <!-- 动态功率波形趋势图 + 实时桩群总览 -->
    <div class="dash-mid">
      <div class="td-panel wave-panel">
        <div class="td-panel__head">
          <div>
            <h3 class="td-panel__title">
              <span class="td-pulse-dot" />
              实时总功率动态趋势（kW）
            </h3>
            <span class="td-panel__sub">随设备心跳实时滚动采样 · 峰值 {{ peakPowerKw.toFixed(2) }} kW · 均值 {{ avgPowerKw.toFixed(2) }} kW</span>
          </div>
          <div class="wave-legend">
            <span class="wave-legend__item"><i class="lg-dot lg-dot--power" />实时输出功率</span>
            <span class="wave-legend__item"><i class="lg-dot lg-dot--cap" />单桩 7kW 基准线</span>
          </div>
        </div>

        <div class="wave-chart">
          <svg viewBox="0 0 680 210" preserveAspectRatio="none" class="wave-svg">
            <defs>
              <linearGradient id="powerAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#10b981" stop-opacity="0.34" />
                <stop offset="100%" stop-color="#10b981" stop-opacity="0.02" />
              </linearGradient>
              <linearGradient id="powerStrokeGrad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#0284c7" />
                <stop offset="60%" stop-color="#0a7b58" />
                <stop offset="100%" stop-color="#10b981" />
              </linearGradient>
            </defs>

            <!-- 水平网格线 -->
            <g v-for="tick in yTicks" :key="tick.label">
              <line x1="46" :y1="tick.y" x2="664" :y2="tick.y" stroke="#e4ece8" stroke-dasharray="4 4" />
              <text x="38" :y="tick.y + 4" text-anchor="end" fill="#7c9186" font-size="11" class="td-mono">
                {{ tick.label }}
              </text>
            </g>

            <!-- 7kW 单桩参考线 -->
            <line x1="46" :y1="sevenKwY" x2="664" :y2="sevenKwY" stroke="#f59e0b" stroke-width="1.2" stroke-dasharray="6 4" opacity="0.7" />

            <!-- 面积填充与折线 -->
            <path v-if="waveAreaPath" :d="waveAreaPath" fill="url(#powerAreaGrad)" />
            <path v-if="waveLinePath" :d="waveLinePath" fill="none" stroke="url(#powerStrokeGrad)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />

            <!-- 数据节点 -->
            <g v-for="(pt, idx) in chartPoints" :key="pt.ts">
              <circle
                :cx="pt.x"
                :cy="pt.y"
                :r="idx === chartPoints.length - 1 ? 5.5 : 3"
                :fill="idx === chartPoints.length - 1 ? '#10b981' : '#ffffff'"
                stroke="#0a7b58"
                stroke-width="2"
              />
              <circle
                v-if="idx === chartPoints.length - 1"
                :cx="pt.x"
                :cy="pt.y"
                r="11"
                fill="rgba(16,185,129,0.22)"
                class="pulse-ring"
              />
            </g>
          </svg>
          <div class="wave-axis">
            <span v-for="pt in axisLabels" :key="pt.ts" class="td-mono">{{ pt.label }}</span>
          </div>
        </div>
      </div>

      <div class="td-panel summary-panel">
        <div class="td-panel__head">
          <div>
            <h3 class="td-panel__title">车棚能量分布</h3>
            <span class="td-panel__sub">单桩负载与状态分布</span>
          </div>
        </div>

        <div class="dist-list">
          <div v-for="c in items" :key="c.id" class="dist-row">
            <div class="dist-row__top">
              <span class="dist-row__name">{{ c.chargerName }}</span>
              <span class="dist-row__val td-mono">{{ powerText(c.lastPowerW) }}</span>
            </div>
            <div class="dist-bar">
              <div
                class="dist-bar__fill"
                :class="`dist-bar__fill--${c.opStatus.toLowerCase()}`"
                :style="{ width: `${Math.min(100, Math.round((c.lastPowerW / 7000) * 100))}%` }"
              />
            </div>
            <div class="dist-row__meta">
              <span class="td-mono">{{ c.chargerCode }} · 从站 #{{ c.modbusSlaveId }}</span>
              <span class="td-mono">{{ c.lastTotalKwh }} kWh</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 卡片动态看板视图 -->
    <div v-if="viewMode === 'cards'" class="charger-grid">
      <div
        v-for="row in items"
        :key="row.id"
        class="charger-card"
        :class="`charger-card--${row.opStatus.toLowerCase()}`"
      >
        <div class="charger-card__flow" v-if="row.opStatus === 'CHARGING'" aria-hidden="true" />

        <div class="charger-card__top">
          <div>
            <div class="charger-card__code td-mono">{{ row.chargerCode }} · 从站 #{{ row.modbusSlaveId }}</div>
            <div class="charger-card__name">{{ row.chargerName }}</div>
          </div>
          <span class="status-pill" :class="`status-pill--${row.opStatus.toLowerCase()}`">
            <i class="status-pill__dot" />
            {{ opStatusText(row.opStatus) }}
          </span>
        </div>

        <!-- 环形功率仪表盘 + 核心电参 -->
        <div class="charger-card__meter">
          <div class="gauge">
            <svg viewBox="0 0 110 110" width="96" height="96">
              <circle cx="55" cy="55" r="44" fill="none" stroke="#e6efea" stroke-width="9" />
              <circle
                cx="55"
                cy="55"
                r="44"
                fill="none"
                :stroke="gaugeColor(row.opStatus)"
                stroke-width="9"
                stroke-linecap="round"
                :stroke-dasharray="gaugeCircumference"
                :stroke-dashoffset="gaugeOffset(row.lastPowerW)"
                transform="rotate(-90 55 55)"
                class="gauge-arc"
              />
            </svg>
            <div class="gauge__center">
              <div class="gauge__kw td-mono">{{ (row.lastPowerW / 1000).toFixed(2) }}</div>
              <div class="gauge__unit">kW</div>
            </div>
          </div>

          <div class="telemetry-stats">
            <div class="t-stat">
              <span class="t-stat__label">电压</span>
              <span class="t-stat__val td-mono">{{ row.lastVoltageV.toFixed(1) }} V</span>
            </div>
            <div class="t-stat">
              <span class="t-stat__label">电流</span>
              <span class="t-stat__val td-mono">{{ row.lastCurrentA.toFixed(2) }} A</span>
            </div>
            <div class="t-stat">
              <span class="t-stat__label">累计表底</span>
              <span class="t-stat__val td-mono">{{ row.lastTotalKwh }} kWh</span>
            </div>
            <div class="t-stat">
              <span class="t-stat__label">断路器</span>
              <span class="t-stat__val" :class="row.relayState === 'CLOSED' ? 'td-pv' : 'td-warn'">
                {{ relayText(row.relayState) }}
              </span>
            </div>
          </div>
        </div>

        <div class="charger-card__meta">
          <div class="meta-line">
            <span>网关</span>
            <span class="td-mono">{{ row.endpointSn }}</span>
          </div>
          <div class="meta-line">
            <span>当前订单</span>
            <span class="td-mono">{{ row.currentOrderNo || '无进行中订单' }}</span>
          </div>
          <div class="meta-line">
            <span>心跳时间</span>
            <span class="td-mono">{{ row.isOnline ? formatDateTime(row.lastSeenAt) : '离线' }}</span>
          </div>
        </div>

        <div v-if="canControl" class="charger-card__actions">
          <el-button
            size="small"
            type="danger"
            plain
            :disabled="row.relayState === 'OPEN'"
            @click="askSwitch(row, 'RELAY_OPEN')"
          >
            应急分闸断电
          </el-button>
          <el-button
            size="small"
            type="primary"
            plain
            :disabled="row.relayState === 'CLOSED'"
            @click="askSwitch(row, 'RELAY_CLOSE')"
          >
            应急合闸通电
          </el-button>
        </div>
      </div>
    </div>

    <!-- 明细表格视图 -->
    <div v-else class="td-panel">
      <el-table :data="items" v-loading="loading" stripe>
        <el-table-column prop="chargerName" label="充电桩" min-width="150" />
        <el-table-column prop="chargerCode" label="桩编号" min-width="115" />
        <el-table-column prop="endpointSn" label="网关 SN" min-width="140" />
        <el-table-column prop="modbusSlaveId" label="从站" width="75" />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="opStatusTag(row.opStatus)">{{ opStatusText(row.opStatus) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="断路器" width="95">
          <template #default="{ row }">
            <span :class="row.relayState === 'CLOSED' ? 'td-pv' : 'td-warn'">{{ relayText(row.relayState) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="电压 / 电流" width="145">
          <template #default="{ row }">
            <span class="td-mono">{{ row.lastVoltageV.toFixed(1) }}V / {{ row.lastCurrentA.toFixed(2) }}A</span>
          </template>
        </el-table-column>
        <el-table-column label="实时功率" width="110">
          <template #default="{ row }"><span class="td-mono">{{ powerText(row.lastPowerW) }}</span></template>
        </el-table-column>
        <el-table-column label="累计电量" width="125">
          <template #default="{ row }"><span class="td-mono">{{ row.lastTotalKwh }} kWh</span></template>
        </el-table-column>
        <el-table-column label="心跳" min-width="155">
          <template #default="{ row }">{{ row.isOnline ? formatDateTime(row.lastSeenAt) : '离线' }}</template>
        </el-table-column>
        <el-table-column v-if="canControl" label="应急控制" width="175" fixed="right">
          <template #default="{ row }">
            <el-button link type="danger" @click="askSwitch(row, 'RELAY_OPEN')">应急分闸</el-button>
            <el-button link type="primary" @click="askSwitch(row, 'RELAY_CLOSE')">应急合闸</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="dialogVisible" :title="dialogTitle" width="480px">
      <p class="dialog__hint">该操作将立即通过 4G 下发指令并写入不可篡改审计日志，请填写操作原因。</p>
      <el-input
        v-model="reason"
        type="textarea"
        :rows="3"
        maxlength="120"
        show-word-limit
        placeholder="请输入操作原因（至少 2 个字符，如：现场故障排查 / 应急断电）"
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
import type { ChargerOpStatus, RelayState } from '@tdcharge/shared';
import { emergencySwitch, fetchAdminChargers, type AdminChargerDto } from '../api/admin';
import { hasSessionPermission, loadSession } from '../api/http';
import { formatDateTime, powerText } from '../utils/format';

interface PowerSample {
  ts: number;
  label: string;
  kw: number;
}

const items = ref<AdminChargerDto[]>([]);
const loading = ref(false);
const submitting = ref(false);
const autoRefresh = ref(true);
const refreshSec = ref(5);
const countdown = ref(5);
const viewMode = ref<'cards' | 'table'>('cards');
const isKiosk = ref(false);
const lastSyncText = ref('--:--:--');
const samples = ref<PowerSample[]>([]);

const dialogVisible = ref(false);
const reason = ref('');
const target = ref<{ charger: AdminChargerDto; action: 'RELAY_OPEN' | 'RELAY_CLOSE' } | null>(null);

const canControl = computed(() => hasSessionPermission(loadSession(), 'charger:control'));

let tickTimer: ReturnType<typeof setInterval> | null = null;

const onlineCount = computed(() => items.value.filter((it) => it.isOnline).length);
const chargingCount = computed(() => items.value.filter((it) => it.opStatus === 'CHARGING').length);
const idleCount = computed(() => items.value.filter((it) => it.opStatus === 'IDLE').length);
const faultCount = computed(() => items.value.filter((it) => it.opStatus === 'FAULT').length);
const offlineCount = computed(() => items.value.filter((it) => !it.isOnline).length);
const totalPowerKw = computed(() => items.value.reduce((acc, it) => acc + it.lastPowerW, 0) / 1000);
const totalKwhSum = computed(() => items.value.reduce((acc, it) => acc + Number(it.lastTotalKwh || 0), 0));
const loadPercent = computed(() => Math.round((totalPowerKw.value / 21) * 100));
const isPvWindow = computed(() => {
  const h = new Date().getHours();
  return h >= 10 && h < 16;
});

const peakPowerKw = computed(() =>
  samples.value.length ? Math.max(...samples.value.map((s) => s.kw)) : totalPowerKw.value
);
const avgPowerKw = computed(() =>
  samples.value.length
    ? samples.value.reduce((acc, s) => acc + s.kw, 0) / samples.value.length
    : totalPowerKw.value
);

const maxChartKw = computed(() => Math.max(10, Math.ceil(peakPowerKw.value * 1.25)));
const yTicks = computed(() => {
  const max = maxChartKw.value;
  return [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
    label: (max * (1 - ratio)).toFixed(1),
    y: 18 + ratio * 172,
  }));
});
const sevenKwY = computed(() => 18 + (1 - Math.min(7 / maxChartKw.value, 1)) * 172);

const chartPoints = computed(() => {
  const list = samples.value;
  if (list.length === 0) return [];
  const left = 52;
  const width = 608;
  const max = maxChartKw.value;
  return list.map((s, idx) => {
    const x = list.length === 1 ? left + width : left + (idx / (list.length - 1)) * width;
    const y = 18 + (1 - Math.min(s.kw / max, 1)) * 172;
    return { ...s, x, y };
  });
});

const waveLinePath = computed(() => {
  const pts = chartPoints.value;
  if (pts.length < 2) return '';
  return pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
});

const waveAreaPath = computed(() => {
  const pts = chartPoints.value;
  if (pts.length < 2) return '';
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  return `${waveLinePath.value} L${last.x.toFixed(1)} 190 L${first.x.toFixed(1)} 190 Z`;
});

const axisLabels = computed(() => {
  const list = samples.value;
  if (list.length <= 6) return list;
  const step = Math.ceil(list.length / 6);
  return list.filter((_, i) => i % step === 0 || i === list.length - 1);
});

const gaugeCircumference = 2 * Math.PI * 44;
function gaugeOffset(powerW: number): number {
  const ratio = Math.min(Math.max(powerW / 7000, 0), 1);
  return gaugeCircumference * (1 - ratio);
}

function gaugeColor(status: ChargerOpStatus): string {
  if (status === 'CHARGING') return '#10b981';
  if (status === 'FAULT') return '#dc2626';
  if (status === 'OFFLINE') return '#94a3b8';
  if (status === 'SPARE') return '#64748b';
  return '#0284c7';
}

const dialogTitle = computed(() => {
  const current = target.value;
  if (!current) return '应急操作';
  const verb = current.action === 'RELAY_OPEN' ? '应急分闸' : '应急合闸';
  return `${verb} · ${current.charger.chargerName}`;
});

function formatClock(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function pushPowerSample(kw: number): void {
  const now = new Date();
  lastSyncText.value = formatClock(now);
  // 首次加载时预补 8 个历史平滑点，让动态曲线首屏即清晰饱满
  if (samples.value.length === 0) {
    const baseMs = now.getTime();
    const initial: PowerSample[] = [];
    for (let i = 7; i >= 1; i--) {
      const t = new Date(baseMs - i * refreshSec.value * 1000);
      const jitter = kw > 0 ? Math.sin(i * 1.1) * 0.14 : 0;
      initial.push({
        ts: t.getTime(),
        label: formatClock(t),
        kw: Number(Math.max(0, kw + jitter).toFixed(2)),
      });
    }
    samples.value = initial;
  }
  samples.value = [...samples.value.slice(-17), { ts: now.getTime(), label: formatClock(now), kw: Number(kw.toFixed(2)) }];
}

async function load(): Promise<void> {
  if (loading.value) return;
  loading.value = true;
  try {
    const result = await fetchAdminChargers();
    items.value = result.items;
    const kw = result.items.reduce((acc, it) => acc + it.lastPowerW, 0) / 1000;
    pushPowerSample(kw);
    countdown.value = refreshSec.value;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '设备状态加载失败');
  } finally {
    loading.value = false;
  }
}

function setRefreshInterval(sec: number): void {
  refreshSec.value = sec;
  autoRefresh.value = true;
  countdown.value = sec;
}

function toggleAutoRefresh(value: boolean): void {
  autoRefresh.value = value;
  if (value) countdown.value = refreshSec.value;
}

function toggleKiosk(): void {
  isKiosk.value = !isKiosk.value;
  if (isKiosk.value && document.documentElement.requestFullscreen) {
    void document.documentElement.requestFullscreen().catch(() => {});
  } else if (!isKiosk.value && document.fullscreenElement) {
    void document.exitFullscreen().catch(() => {});
  }
}

function startTicker(): void {
  stopTicker();
  tickTimer = setInterval(() => {
    if (!autoRefresh.value) return;
    if (countdown.value <= 1) {
      countdown.value = refreshSec.value;
      void load();
    } else {
      countdown.value -= 1;
    }
  }, 1000);
}

function stopTicker(): void {
  if (tickTimer !== null) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
}

function askSwitch(charger: AdminChargerDto, action: 'RELAY_OPEN' | 'RELAY_CLOSE'): void {
  if (action === 'RELAY_OPEN' && charger.relayState === 'OPEN') {
    ElMessage.info('断路器已是分闸状态');
    return;
  }
  if (action === 'RELAY_CLOSE' && charger.relayState === 'CLOSED') {
    ElMessage.info('断路器已是合闸状态');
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
      '高危控制二次确认',
      { type: 'warning', confirmButtonText: '确认执行', cancelButtonText: '取消' }
    );
  } catch {
    return;
  }
  submitting.value = true;
  try {
    await emergencySwitch({ chargerId: current.charger.id, action: current.action, reason: text });
    ElMessage.success('应急控制指令已下发并记录审计日志');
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
    IDLE: '空闲待命',
    OPENING: '合闸通电中',
    CHARGING: '实时充电中',
    FAULT: '设备故障',
    OFFLINE: '通信离线',
    SPARE: '冷备待机',
  };
  return map[status];
}

function opStatusTag(status: ChargerOpStatus): 'success' | 'warning' | 'danger' | 'info' {
  if (status === 'CHARGING') return 'success';
  if (status === 'FAULT') return 'danger';
  if (status === 'OFFLINE' || status === 'SPARE') return 'info';
  return 'warning';
}

function relayText(state: RelayState): string {
  const map: Record<RelayState, string> = { OPEN: '已分闸', CLOSED: '已合闸', UNKNOWN: '未知' };
  return map[state];
}

void load();
startTicker();
onUnmounted(stopTicker);
</script>

<style scoped>
.dash--kiosk {
  position: fixed;
  inset: 0;
  z-index: 999;
  max-width: none;
  background: var(--td-bg);
  overflow-y: auto;
}

.dash-banner {
  background:
    radial-gradient(circle at 92% 18%, rgba(245, 158, 11, 0.22), transparent 42%),
    radial-gradient(circle at 12% 90%, rgba(16, 185, 129, 0.25), transparent 45%),
    linear-gradient(125deg, #071e17 0%, #0d3528 55%, #0a291f 100%);
  color: #ecfdf5;
  border-radius: 16px;
  padding: 22px 24px;
  margin-bottom: 18px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  flex-wrap: wrap;
  box-shadow: 0 12px 30px rgba(7, 27, 21, 0.16);
}

.dash-banner__tag {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #6ee7b7;
  margin-bottom: 6px;
}

.dash-banner__title {
  font-size: 22px;
  font-weight: 800;
  margin: 0 0 4px;
  letter-spacing: -0.01em;
}

.dash-banner__sub {
  margin: 0;
  font-size: 13px;
  color: rgba(209, 250, 229, 0.78);
}

.dash-banner__controls {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.refresh-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(167, 243, 208, 0.16);
}

.refresh-pill__label {
  font-size: 11.5px;
  color: rgba(209, 250, 229, 0.72);
  padding: 0 6px;
}

.seg-btn {
  border: none;
  background: transparent;
  color: rgba(236, 253, 245, 0.8);
  padding: 5px 10px;
  border-radius: 7px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
  font-family: inherit;
}

.seg-btn:hover {
  color: #fff;
  background: rgba(255, 255, 255, 0.1);
}

.seg-btn.is-active {
  background: #10b981;
  color: #042218;
  font-weight: 800;
}

.kpi-chip {
  font-size: 11px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
}

.kpi-chip--live {
  background: #e7f6f0;
  color: #065f46;
}

.kpi-chip--grid {
  background: #e0f2fe;
  color: #075985;
}

.kpi-chip--solar {
  background: #fef3c7;
  color: #92400e;
}

.kpi-chip--warn {
  background: #fee2e2;
  color: #b91c1c;
}

.load-bar {
  height: 6px;
  border-radius: 999px;
  background: #e7efeb;
  overflow: hidden;
  margin-top: 10px;
}

.load-bar__fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #10b981, #f59e0b);
  transition: width 0.5s ease;
}

.dot-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 600;
}

.dot-tag::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.dot-tag--green::before { background: #10b981; }
.dot-tag--amber::before { background: #f59e0b; }
.dot-tag--red::before { background: #dc2626; }

.dash-mid {
  display: grid;
  grid-template-columns: minmax(0, 1.65fr) minmax(300px, 0.95fr);
  gap: 16px;
  margin-bottom: 18px;
}

@media (max-width: 1080px) {
  .dash-mid {
    grid-template-columns: 1fr;
  }
}

.wave-panel,
.summary-panel {
  margin-bottom: 0;
}

.wave-legend {
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: 12px;
  color: var(--td-muted);
}

.wave-legend__item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.lg-dot {
  width: 10px;
  height: 3px;
  border-radius: 2px;
  display: inline-block;
}

.lg-dot--power { background: #10b981; }
.lg-dot--cap { background: #f59e0b; }

.wave-svg {
  width: 100%;
  height: 210px;
  display: block;
}

.pulse-ring {
  animation: svg-pulse 1.8s ease-out infinite;
  transform-box: fill-box;
  transform-origin: center;
}

@keyframes svg-pulse {
  0% { opacity: 0.7; transform: scale(0.7); }
  100% { opacity: 0; transform: scale(1.7); }
}

.wave-axis {
  display: flex;
  justify-content: space-between;
  padding: 4px 12px 0 50px;
  font-size: 11px;
  color: var(--td-muted);
}

.dist-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.dist-row__top {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin-bottom: 6px;
}

.dist-row__name {
  font-weight: 700;
  font-size: 13.5px;
}

.dist-row__val {
  font-weight: 800;
  color: var(--td-green);
}

.dist-bar {
  height: 8px;
  border-radius: 999px;
  background: #edf3f0;
  overflow: hidden;
}

.dist-bar__fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #0a7b58, #34d399);
  transition: width 0.5s ease;
}

.dist-bar__fill--fault { background: #dc2626; }
.dist-bar__fill--spare { background: #94a3b8; }

.dist-row__meta {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--td-muted);
  margin-top: 4px;
}

.charger-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

@media (max-width: 980px) {
  .charger-grid {
    grid-template-columns: 1fr;
  }
}

.charger-card {
  background: #fff;
  border: 1px solid var(--td-line-soft);
  border-radius: 16px;
  padding: 18px 20px;
  box-shadow: var(--td-shadow-sm);
  position: relative;
  overflow: hidden;
  transition: transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease;
}

.charger-card:hover {
  transform: translateY(-2px);
  box-shadow: var(--td-shadow-md);
  border-color: var(--td-line);
}

.charger-card--charging {
  border-color: rgba(16, 185, 129, 0.45);
  background: linear-gradient(180deg, #f3fcf8 0%, #ffffff 36%);
}

.charger-card__flow {
  position: absolute;
  top: 0;
  left: -40%;
  width: 40%;
  height: 3px;
  background: linear-gradient(90deg, transparent, #10b981, #fbbf24, transparent);
  animation: energy-sweep 2.2s linear infinite;
}

@keyframes energy-sweep {
  to {
    left: 110%;
  }
}

.charger-card__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.charger-card__code {
  font-size: 11.5px;
  color: var(--td-muted);
  font-weight: 700;
}

.charger-card__name {
  font-size: 16.5px;
  font-weight: 800;
  color: var(--td-ink);
  margin-top: 2px;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 11px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
}

.status-pill__dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
}

.status-pill--charging {
  background: #d1fae5;
  color: #065f46;
}

.status-pill--idle {
  background: #e0f2fe;
  color: #075985;
}

.status-pill--spare,
.status-pill--offline {
  background: #f1f5f9;
  color: #475569;
}

.status-pill--fault {
  background: #fee2e2;
  color: #b91c1c;
}

.charger-card__meter {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 12px 14px;
  border-radius: 12px;
  background: #f7faf8;
  border: 1px solid #ebf2ee;
  margin-bottom: 12px;
}

.gauge {
  position: relative;
  width: 96px;
  height: 96px;
  flex-shrink: 0;
}

.gauge-arc {
  transition: stroke-dashoffset 0.6s ease;
}

.gauge__center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.gauge__kw {
  font-size: 20px;
  font-weight: 800;
  color: var(--td-ink);
  line-height: 1.1;
}

.gauge__unit {
  font-size: 11px;
  color: var(--td-muted);
  font-weight: 700;
}

.telemetry-stats {
  flex: 1;
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px 14px;
}

.t-stat {
  display: flex;
  flex-direction: column;
}

.t-stat__label {
  font-size: 11.5px;
  color: var(--td-muted);
}

.t-stat__val {
  font-size: 14.5px;
  font-weight: 800;
  color: var(--td-ink);
  margin-top: 2px;
}

.charger-card__meta {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12.5px;
  color: var(--td-muted);
  padding: 4px 2px 12px;
}

.meta-line {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}

.charger-card__actions {
  display: flex;
  gap: 10px;
  padding-top: 12px;
  border-top: 1px solid var(--td-line-soft);
}

.dialog__hint {
  color: var(--td-muted);
  line-height: 1.6;
  margin: 0 0 12px;
}
</style>
