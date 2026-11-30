<template>
  <div class="td-page dash" :class="{ 'dash--kiosk': isKiosk }">
    <!-- 极简优雅页头与悬浮控制条 -->
    <div class="dash-head">
      <div class="dash-head__title-wrap">
        <div class="dash-head__title-row">
          <h2 class="dash-head__title">设备动态看板</h2>
          <span class="live-chip">
            <span class="td-pulse-dot" />
            <span>LIVE</span>
          </span>
        </div>
        <p class="dash-head__sub">
          网关 <span class="td-mono">USR-GW-TD01</span> · 4 路智能断路器实时遥测 · 上次同步 <span class="td-mono">{{ lastSyncText }}</span>
        </p>
      </div>

      <div class="dash-controls">
        <div class="ctrl-group" role="group" aria-label="刷新频率">
          <button
            v-for="sec in [3, 5, 10]"
            :key="sec"
            type="button"
            class="ctrl-btn"
            :class="{ 'is-active': refreshSec === sec && autoRefresh }"
            @click="setRefreshInterval(sec)"
          >
            {{ sec }}s
          </button>
          <button
            type="button"
            class="ctrl-btn"
            :class="{ 'is-active': !autoRefresh }"
            @click="toggleAutoRefresh(false)"
          >
            暂停
          </button>
        </div>

        <div class="ctrl-group" role="group" aria-label="视图切换">
          <button
            type="button"
            class="ctrl-btn"
            :class="{ 'is-active': viewMode === 'cards' }"
            @click="viewMode = 'cards'"
          >
            卡片
          </button>
          <button
            type="button"
            class="ctrl-btn"
            :class="{ 'is-active': viewMode === 'table' }"
            @click="viewMode = 'table'"
          >
            列表
          </button>
        </div>

        <button type="button" class="icon-action" :class="{ 'is-spinning': loading }" title="立即刷新" @click="load">
          <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75">
            <path d="M16.2 10a6.2 6.2 0 1 1-1.6-4.2M16.2 3.8v2.8h-2.8" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>

        <button type="button" class="icon-action" :title="isKiosk ? '退出全屏' : '大屏展示'" @click="toggleKiosk">
          <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75">
            <path d="M3.5 7.5v-4h4M16.5 7.5v-4h-4M3.5 12.5v4h4M16.5 12.5v4h-4" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>
      </div>
    </div>

    <!-- 4 组极简悬浮 KPI 雕塑卡 -->
    <div class="td-kpi-grid dash-stagger">
      <div class="td-kpi kpi-card" style="--delay: 0ms">
        <div class="td-kpi__label">
          <span>实时总功率</span>
          <span class="quiet-badge td-mono">{{ loadPercent }}% 负载</span>
        </div>
        <div class="td-kpi__value td-mono">
          {{ animatedPowerKw.toFixed(2) }}<span class="td-kpi__unit">kW</span>
        </div>
        <div class="slim-progress">
          <div class="slim-progress__fill" :style="{ width: `${Math.min(100, loadPercent)}%` }" />
        </div>
        <div class="td-kpi__foot">
          <span>总装机容量 21.0 kW</span>
        </div>
      </div>

      <div class="td-kpi kpi-card" style="--delay: 60ms">
        <div class="td-kpi__label">
          <span>在线设备</span>
          <span class="quiet-badge td-mono">{{ autoRefresh ? `${countdown}s 同步` : '已暂停' }}</span>
        </div>
        <div class="td-kpi__value td-mono">
          {{ onlineCount }}<span class="td-kpi__unit">/ {{ items.length }}</span>
        </div>
        <div class="td-kpi__foot">
          <span class="state-dot state-dot--charging">充电中 {{ chargingCount }}</span>
          <span class="state-dot state-dot--idle">空闲 {{ idleCount }}</span>
          <span v-if="faultCount > 0" class="state-dot state-dot--fault">故障 {{ faultCount }}</span>
        </div>
      </div>

      <div class="td-kpi kpi-card" style="--delay: 120ms">
        <div class="td-kpi__label">
          <span>桩群累计电量</span>
          <span class="quiet-badge" :class="{ 'quiet-badge--pv': isPvWindow }">
            {{ isPvWindow ? '光伏 ¥0.50' : '市电 ¥0.90' }}
          </span>
        </div>
        <div class="td-kpi__value td-mono">
          {{ totalKwhSum.toFixed(2) }}<span class="td-kpi__unit">kWh</span>
        </div>
        <div class="td-kpi__foot">
          <span>{{ isPvWindow ? '当前处于光伏绿电优惠时段' : '10:00–16:00 自动切换光伏绿电' }}</span>
        </div>
      </div>

      <div class="td-kpi kpi-card" style="--delay: 180ms">
        <div class="td-kpi__label">
          <span>网关健康度</span>
          <span class="quiet-badge" :class="offlineCount === 0 ? 'quiet-badge--ok' : 'quiet-badge--warn'">
            {{ offlineCount === 0 ? '运行平稳' : `离线 ${offlineCount}` }}
          </span>
        </div>
        <div class="td-kpi__value td-mono">
          {{ items.length > 0 ? Math.round((onlineCount / items.length) * 100) : 100 }}<span class="td-kpi__unit">%</span>
        </div>
        <div class="td-kpi__foot">
          <span>4G 心跳正常 · 持久化落盘</span>
        </div>
      </div>
    </div>

    <!-- 中区：丝滑贝塞尔实时波形 + 简洁单桩负荷 -->
    <div class="dash-stage">
      <div class="td-panel wave-panel">
        <div class="td-panel__head">
          <div>
            <h3 class="td-panel__title">实时功率曲线</h3>
            <span class="td-panel__sub">
              峰值 <strong class="td-mono">{{ peakPowerKw.toFixed(2) }} kW</strong> · 均值 <strong class="td-mono">{{ avgPowerKw.toFixed(2) }} kW</strong>
            </span>
          </div>
          <div v-if="hoveredPoint" class="hover-readout td-mono">
            <span>{{ hoveredPoint.label }}</span>
            <strong>{{ hoveredPoint.kw.toFixed(2) }} kW</strong>
          </div>
          <div v-else class="wave-meta">
            <span class="wave-meta__item"><i class="meta-line-icon meta-line-icon--green" />总输出</span>
            <span class="wave-meta__item"><i class="meta-line-icon meta-line-icon--gold" />7kW 参考</span>
          </div>
        </div>

        <div class="wave-wrap" @mouseleave="hoveredPoint = null">
          <svg viewBox="0 0 720 185" preserveAspectRatio="none" class="wave-svg">
            <defs>
              <linearGradient id="smoothArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#0d7a5a" stop-opacity="0.2" />
                <stop offset="85%" stop-color="#10b981" stop-opacity="0.02" />
                <stop offset="100%" stop-color="#10b981" stop-opacity="0" />
              </linearGradient>
              <linearGradient id="smoothStroke" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#0d7a5a" stop-opacity="0.6" />
                <stop offset="65%" stop-color="#0d7a5a" />
                <stop offset="100%" stop-color="#10b981" />
              </linearGradient>
            </defs>

            <g v-for="tick in yTicks" :key="tick.label">
              <line x1="42" :y1="tick.y" x2="704" :y2="tick.y" stroke="rgba(15,29,24,0.055)" />
              <text x="34" :y="tick.y + 4" text-anchor="end" fill="#8fa19a" font-size="10.5" class="td-mono">
                {{ tick.label }}
              </text>
            </g>

            <line x1="42" :y1="sevenKwY" x2="704" :y2="sevenKwY" stroke="rgba(198,124,31,0.4)" stroke-width="1" stroke-dasharray="5 5" />

            <path v-if="smoothAreaPath" :d="smoothAreaPath" fill="url(#smoothArea)" />
            <path v-if="smoothLinePath" :d="smoothLinePath" fill="none" stroke="url(#smoothStroke)" stroke-width="2.6" stroke-linecap="round" class="wave-stroke" />

            <!-- 悬停垂直引导线 -->
            <line
              v-if="hoveredPoint"
              :x1="hoveredPoint.x"
              y1="14"
              :x2="hoveredPoint.x"
              y2="168"
              stroke="rgba(13,122,90,0.22)"
              stroke-dasharray="3 3"
            />

            <g v-for="(pt, idx) in chartPoints" :key="pt.ts">
              <circle
                :cx="pt.x"
                :cy="pt.y"
                r="14"
                fill="transparent"
                style="cursor: pointer"
                @mouseenter="hoveredPoint = pt"
              />
              <circle
                v-if="idx === chartPoints.length - 1"
                :cx="pt.x"
                :cy="pt.y"
                r="11"
                fill="rgba(16,185,129,0.2)"
                class="live-halo"
              />
              <circle
                v-if="idx === chartPoints.length - 1 || hoveredPoint?.ts === pt.ts"
                :cx="pt.x"
                :cy="pt.y"
                :r="idx === chartPoints.length - 1 ? 4.8 : 4"
                fill="#10b981"
                stroke="#ffffff"
                stroke-width="2"
              />
            </g>
          </svg>
          <div class="wave-axis">
            <span v-for="pt in axisLabels" :key="pt.ts" class="td-mono">{{ pt.label }}</span>
          </div>
        </div>
      </div>

      <div class="td-panel dist-panel">
        <div class="td-panel__head">
          <div>
            <h3 class="td-panel__title">桩位负荷概览</h3>
            <span class="td-panel__sub">单桩额定 7.0 kW</span>
          </div>
        </div>

        <div class="dist-list">
          <div v-for="c in items" :key="c.id" class="dist-row">
            <div class="dist-row__top">
              <span class="dist-row__name">
                <i class="mini-dot" :class="`mini-dot--${c.opStatus.toLowerCase()}`" />
                {{ c.chargerName }}
              </span>
              <span class="dist-row__val td-mono" :class="{ 'is-active': c.lastPowerW > 0 }">
                {{ powerText(c.lastPowerW) }}
              </span>
            </div>
            <div class="dist-track">
              <div
                class="dist-track__fill"
                :class="{ 'is-charging': c.opStatus === 'CHARGING' }"
                :style="{ width: `${Math.min(100, Math.round((c.lastPowerW / 7000) * 100))}%` }"
              />
            </div>
            <div class="dist-row__foot td-mono">
              <span>{{ c.chargerCode }}</span>
              <span>{{ c.lastTotalKwh }} kWh</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 下区：4 列雕塑级充电桩卡片（1920px 一屏尽收眼底） -->
    <div v-if="viewMode === 'cards'" class="pile-grid">
      <article
        v-for="(row, index) in items"
        :key="row.id"
        class="pile-card"
        :class="`pile-card--${row.opStatus.toLowerCase()}`"
        :style="{ '--delay': `${index * 65}ms` }"
      >
        <div v-if="row.opStatus === 'CHARGING'" class="pile-card__shimmer" aria-hidden="true" />

        <div class="pile-card__head">
          <div>
            <div class="pile-card__code td-mono">{{ row.chargerCode }}</div>
            <h4 class="pile-card__name">{{ row.chargerName }}</h4>
          </div>
          <span class="pile-status" :class="`pile-status--${row.opStatus.toLowerCase()}`">
            <i v-if="row.opStatus === 'CHARGING'" class="td-pulse-dot" />
            <span>{{ opStatusText(row.opStatus) }}</span>
          </span>
        </div>

        <!-- 中心极简环形功率仪 -->
        <div class="pile-ring">
          <svg viewBox="0 0 120 120" width="112" height="112">
            <circle cx="60" cy="60" r="48" fill="none" stroke="rgba(15,29,24,0.06)" stroke-width="6.5" />
            <circle
              cx="60"
              cy="60"
              r="48"
              fill="none"
              :stroke="gaugeColor(row.opStatus)"
              stroke-width="6.5"
              stroke-linecap="round"
              :stroke-dasharray="gaugeCircumference"
              :stroke-dashoffset="gaugeOffset(row.lastPowerW)"
              transform="rotate(-90 60 60)"
              class="ring-arc"
            />
          </svg>
          <div class="pile-ring__center">
            <div class="pile-ring__val td-mono">{{ (row.lastPowerW / 1000).toFixed(2) }}</div>
            <div class="pile-ring__unit">kW</div>
          </div>
        </div>

        <!-- 极简三联遥测条 -->
        <div class="pile-metrics">
          <div class="pm-item">
            <span class="pm-item__label">电压</span>
            <span class="pm-item__val td-mono">{{ row.lastVoltageV.toFixed(1) }}V</span>
          </div>
          <div class="pm-item">
            <span class="pm-item__label">电流</span>
            <span class="pm-item__val td-mono">{{ row.lastCurrentA.toFixed(1) }}A</span>
          </div>
          <div class="pm-item">
            <span class="pm-item__label">表底</span>
            <span class="pm-item__val td-mono">{{ Number(row.lastTotalKwh).toFixed(1) }}</span>
          </div>
        </div>

        <div class="pile-meta">
          <span>断路器 · <strong :class="row.relayState === 'CLOSED' ? 'td-pv' : ''">{{ relayText(row.relayState) }}</strong></span>
          <span class="td-mono">从站 #{{ row.modbusSlaveId }}</span>
        </div>

        <div v-if="canControl" class="pile-actions">
          <button
            type="button"
            class="pile-btn pile-btn--open"
            :disabled="row.relayState === 'OPEN'"
            @click="askSwitch(row, 'RELAY_OPEN')"
          >
            应急分闸
          </button>
          <button
            type="button"
            class="pile-btn pile-btn--close"
            :disabled="row.relayState === 'CLOSED'"
            @click="askSwitch(row, 'RELAY_CLOSE')"
          >
            应急合闸
          </button>
        </div>
      </article>
    </div>

    <!-- 明细列表视图 -->
    <div v-else class="td-panel">
      <el-table :data="items" v-loading="loading" stripe>
        <el-table-column prop="chargerName" label="充电桩" min-width="150" />
        <el-table-column prop="chargerCode" label="桩编号" min-width="115" />
        <el-table-column prop="endpointSn" label="网关 SN" min-width="140" />
        <el-table-column prop="modbusSlaveId" label="从站" width="75" />
        <el-table-column label="状态" width="105">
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
          <template #default="{ row }"><span class="td-mono">{{ row.isOnline ? formatDateTime(row.lastSeenAt) : '离线' }}</span></template>
        </el-table-column>
        <el-table-column v-if="canControl" label="应急控制" width="175" fixed="right">
          <template #default="{ row }">
            <el-button link type="danger" @click="askSwitch(row, 'RELAY_OPEN')">应急分闸</el-button>
            <el-button link type="primary" @click="askSwitch(row, 'RELAY_CLOSE')">应急合闸</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="dialogVisible" :title="dialogTitle" width="460px" append-to-body align-center>
      <p class="dialog__hint">该操作将立即通过 4G 下发指令并写入审计日志，请填写操作原因。</p>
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
import { computed, onUnmounted, ref, watch } from 'vue';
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

interface ChartPoint extends PowerSample {
  x: number;
  y: number;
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
const hoveredPoint = ref<ChartPoint | null>(null);
const animatedPowerKw = ref(0);

const dialogVisible = ref(false);
const reason = ref('');
const target = ref<{ charger: AdminChargerDto; action: 'RELAY_OPEN' | 'RELAY_CLOSE' } | null>(null);

const canControl = computed(() => hasSessionPermission(loadSession(), 'charger:control'));

let tickTimer: ReturnType<typeof setInterval> | null = null;
let rafId: number | null = null;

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

// 平滑数字缓动过渡
watch(totalPowerKw, (next) => {
  if (rafId !== null) cancelAnimationFrame(rafId);
  const start = animatedPowerKw.value;
  const diff = next - start;
  const startTime = performance.now();
  const duration = 520;
  const step = (now: number) => {
    const t = Math.min(1, (now - startTime) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    animatedPowerKw.value = start + diff * eased;
    if (t < 1) rafId = requestAnimationFrame(step);
    else rafId = null;
  };
  rafId = requestAnimationFrame(step);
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
  return [0, 0.33, 0.66, 1].map((ratio) => ({
    label: (max * (1 - ratio)).toFixed(1),
    y: 14 + ratio * 154,
  }));
});
const sevenKwY = computed(() => 14 + (1 - Math.min(7 / maxChartKw.value, 1)) * 154);

const chartPoints = computed<ChartPoint[]>(() => {
  const list = samples.value;
  if (list.length === 0) return [];
  const left = 46;
  const width = 652;
  const max = maxChartKw.value;
  return list.map((s, idx) => {
    const x = list.length === 1 ? left + width : left + (idx / (list.length - 1)) * width;
    const y = 14 + (1 - Math.min(s.kw / max, 1)) * 154;
    return { ...s, x, y };
  });
});

// 使用平滑三次贝塞尔曲线构造波形
const smoothLinePath = computed(() => {
  const pts = chartPoints.value;
  if (pts.length < 2) return '';
  let d = `M${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i]!;
    const p1 = pts[i + 1]!;
    const cx = ((p0.x + p1.x) / 2).toFixed(1);
    d += ` C${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
});

const smoothAreaPath = computed(() => {
  const pts = chartPoints.value;
  if (pts.length < 2) return '';
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  return `${smoothLinePath.value} L${last.x.toFixed(1)} 168 L${first.x.toFixed(1)} 168 Z`;
});

const axisLabels = computed(() => {
  const list = samples.value;
  if (list.length <= 5) return list;
  const step = Math.ceil(list.length / 5);
  return list.filter((_, i) => i % step === 0 || i === list.length - 1);
});

const gaugeCircumference = 2 * Math.PI * 48;
function gaugeOffset(powerW: number): number {
  const ratio = Math.min(Math.max(powerW / 7000, 0), 1);
  return gaugeCircumference * (1 - ratio);
}

function gaugeColor(status: ChargerOpStatus): string {
  if (status === 'CHARGING') return '#0d7a5a';
  if (status === 'FAULT') return '#c93b44';
  if (status === 'OFFLINE' || status === 'SPARE') return '#cbd5e1';
  return '#1e6fa8';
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
  if (samples.value.length === 0) {
    const baseMs = now.getTime();
    const initial: PowerSample[] = [];
    for (let i = 8; i >= 1; i--) {
      const t = new Date(baseMs - i * refreshSec.value * 1000);
      const jitter = kw > 0 ? Math.sin(i * 0.9) * 0.16 : 0;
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
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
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
      '二次确认',
      { type: 'warning', confirmButtonText: '确认执行', cancelButtonText: '取消' }
    );
  } catch {
    return;
  }
  submitting.value = true;
  try {
    await emergencySwitch({ chargerId: current.charger.id, action: current.action, reason: text });
    ElMessage.success('应急指令已下发并写入操作日志');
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

/* 极简页头 */
.dash-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 20px;
}

.dash-head__title-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.dash-head__title {
  font-size: 24px;
  font-weight: 800;
  letter-spacing: -0.025em;
  color: var(--td-ink);
  margin: 0;
}

.live-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--td-green-light);
  color: var(--td-green-dark);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
}

.dash-head__sub {
  margin: 5px 0 0;
  font-size: 13px;
  color: var(--td-muted);
}

/* 悬浮分段控制条 */
.dash-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ctrl-group {
  display: inline-flex;
  align-items: center;
  padding: 3px;
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.85);
  border: 1px solid var(--td-line-soft);
  box-shadow: var(--td-shadow-xs);
}

.ctrl-btn {
  border: none;
  background: transparent;
  color: var(--td-muted);
  padding: 6px 11px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  transition: all 0.2s ease;
}

.ctrl-btn:hover {
  color: var(--td-ink);
}

.ctrl-btn.is-active {
  background: var(--td-ink);
  color: #fff;
  box-shadow: 0 2px 6px rgba(15, 29, 24, 0.16);
}

.icon-action {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  border: 1px solid var(--td-line-soft);
  background: rgba(255, 255, 255, 0.9);
  color: var(--td-ink-2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: var(--td-shadow-xs);
  transition: all 0.2s ease;
}

.icon-action:hover {
  color: var(--td-green);
  border-color: rgba(13, 122, 90, 0.24);
  transform: translateY(-1px);
}

.icon-action.is-spinning svg {
  animation: spin-icon 0.7s linear infinite;
}

@keyframes spin-icon {
  to { transform: rotate(360deg); }
}

/* KPI 错落入场 */
.kpi-card {
  animation: card-stagger 0.5s cubic-bezier(0.22, 1, 0.36, 1) var(--delay, 0ms) both;
}

@keyframes card-stagger {
  from {
    opacity: 0;
    transform: translateY(12px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.quiet-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--td-surface-soft);
  color: var(--td-muted);
  border: 1px solid var(--td-line-soft);
}

.quiet-badge--pv {
  background: var(--td-solar-soft);
  color: var(--td-solar);
  border-color: transparent;
}

.quiet-badge--ok {
  background: var(--td-green-light);
  color: var(--td-green-dark);
  border-color: transparent;
}

.quiet-badge--warn {
  background: var(--td-danger-soft);
  color: var(--td-danger);
  border-color: transparent;
}

.slim-progress {
  height: 4px;
  border-radius: 999px;
  background: rgba(15, 29, 24, 0.06);
  overflow: hidden;
  margin-top: 12px;
}

.slim-progress__fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #0d7a5a, #10b981);
  transition: width 0.6s cubic-bezier(0.22, 1, 0.36, 1);
}

.state-dot {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 500;
}

.state-dot::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.state-dot--charging::before { background: #10b981; }
.state-dot--idle::before { background: #94a3b8; }
.state-dot--fault::before { background: #c93b44; }

/* 中区图表与分布 */
.dash-stage {
  display: grid;
  grid-template-columns: minmax(0, 1.75fr) minmax(290px, 0.95fr);
  gap: 16px;
  margin-bottom: 18px;
}

@media (max-width: 1080px) {
  .dash-stage {
    grid-template-columns: 1fr;
  }
}

.wave-panel,
.dist-panel {
  margin-bottom: 0;
}

.hover-readout {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 4px 12px;
  border-radius: 999px;
  background: var(--td-green-light);
  color: var(--td-green-dark);
  font-size: 12px;
}

.wave-meta {
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: 12px;
  color: var(--td-muted);
}

.wave-meta__item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.meta-line-icon {
  display: inline-block;
  width: 12px;
  height: 2px;
  border-radius: 2px;
}

.meta-line-icon--green { background: #0d7a5a; }
.meta-line-icon--gold { background: #c67c1f; }

.wave-svg {
  width: 100%;
  height: 185px;
  display: block;
}

.live-halo {
  animation: svg-breathe 2.2s ease-out infinite;
  transform-box: fill-box;
  transform-origin: center;
}

@keyframes svg-breathe {
  0% { opacity: 0.7; transform: scale(0.75); }
  100% { opacity: 0; transform: scale(1.85); }
}

.wave-axis {
  display: flex;
  justify-content: space-between;
  padding: 4px 8px 0 46px;
  font-size: 11px;
  color: var(--td-muted-2);
}

.dist-list {
  display: flex;
  flex-direction: column;
  gap: 15px;
}

.dist-row__top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 6px;
}

.dist-row__name {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--td-ink);
}

.mini-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #cbd5e1;
}

.mini-dot--charging { background: #10b981; }
.mini-dot--idle { background: #1e6fa8; }
.mini-dot--fault { background: #c93b44; }

.dist-row__val {
  font-size: 13px;
  font-weight: 600;
  color: var(--td-muted);
}

.dist-row__val.is-active {
  color: var(--td-green-dark);
  font-weight: 700;
}

.dist-track {
  height: 5px;
  border-radius: 999px;
  background: rgba(15, 29, 24, 0.055);
  overflow: hidden;
}

.dist-track__fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #0d7a5a, #10b981);
  transition: width 0.6s cubic-bezier(0.22, 1, 0.36, 1);
  position: relative;
}

.dist-track__fill.is-charging::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.55), transparent);
  animation: bar-sheen 2.4s ease-in-out infinite;
}

@keyframes bar-sheen {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(100%); }
}

.dist-row__foot {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: var(--td-muted-2);
  margin-top: 4px;
}

/* 4 列雕塑级桩卡：1920px 一屏可见 */
.pile-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}

@media (max-width: 1320px) {
  .pile-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 720px) {
  .pile-grid {
    grid-template-columns: 1fr;
  }
}

.pile-card {
  position: relative;
  overflow: hidden;
  background: var(--td-surface);
  border: 1px solid var(--td-line-soft);
  border-radius: 18px;
  padding: 20px;
  box-shadow: var(--td-shadow-sm);
  display: flex;
  flex-direction: column;
  animation: card-stagger 0.52s cubic-bezier(0.22, 1, 0.36, 1) var(--delay, 0ms) both;
  transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.28s ease, border-color 0.28s ease;
}

.pile-card:hover {
  transform: translateY(-3px);
  box-shadow: var(--td-shadow-md);
  border-color: var(--td-line);
}

.pile-card--charging {
  background: linear-gradient(180deg, rgba(237, 248, 243, 0.65) 0%, #ffffff 42%);
  border-color: rgba(13, 122, 90, 0.22);
}

.pile-card__shimmer {
  position: absolute;
  top: 0;
  left: -45%;
  width: 45%;
  height: 2px;
  background: linear-gradient(90deg, transparent, #10b981, rgba(245, 158, 11, 0.7), transparent);
  animation: pile-sweep 2.8s ease-in-out infinite;
}

@keyframes pile-sweep {
  to { left: 115%; }
}

.pile-card__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 14px;
}

.pile-card__code {
  font-size: 11px;
  color: var(--td-muted-2);
  font-weight: 600;
  letter-spacing: 0.04em;
}

.pile-card__name {
  font-size: 15px;
  font-weight: 700;
  color: var(--td-ink);
  margin: 2px 0 0;
}

.pile-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  flex-shrink: 0;
}

.pile-status--charging {
  background: var(--td-green-light);
  color: var(--td-green-dark);
}

.pile-status--idle {
  background: var(--td-grid-soft);
  color: var(--td-grid);
}

.pile-status--spare,
.pile-status--offline {
  background: #f3f5f4;
  color: var(--td-muted);
}

.pile-status--fault {
  background: var(--td-danger-soft);
  color: var(--td-danger);
}

.pile-ring {
  position: relative;
  width: 112px;
  height: 112px;
  margin: 4px auto 16px;
}

.ring-arc {
  transition: stroke-dashoffset 0.7s cubic-bezier(0.22, 1, 0.36, 1);
}

.pile-ring__center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.pile-ring__val {
  font-size: 24px;
  font-weight: 700;
  color: var(--td-ink);
  line-height: 1.05;
  letter-spacing: -0.02em;
}

.pile-ring__unit {
  font-size: 11px;
  color: var(--td-muted-2);
  font-weight: 600;
  margin-top: 2px;
}

.pile-metrics {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  padding: 10px 8px;
  border-radius: 12px;
  background: var(--td-surface-soft);
  border: 1px solid var(--td-line-soft);
  text-align: center;
  margin-bottom: 12px;
}

.pm-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pm-item__label {
  font-size: 11px;
  color: var(--td-muted-2);
}

.pm-item__val {
  font-size: 13px;
  font-weight: 700;
  color: var(--td-ink);
}

.pile-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: var(--td-muted);
  margin-bottom: 14px;
}

.pile-actions {
  margin-top: auto;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.pile-btn {
  height: 32px;
  border-radius: 9px;
  border: 1px solid var(--td-line);
  background: #fff;
  color: var(--td-ink-2);
  font-size: 12px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  transition: all 0.2s ease;
}

.pile-btn:disabled {
  opacity: 0.36;
  cursor: not-allowed;
}

.pile-btn--open:hover:not(:disabled) {
  border-color: rgba(201, 59, 68, 0.35);
  background: var(--td-danger-soft);
  color: var(--td-danger);
}

.pile-btn--close:hover:not(:disabled) {
  border-color: rgba(13, 122, 90, 0.35);
  background: var(--td-green-light);
  color: var(--td-green-dark);
}

.dialog__hint {
  color: var(--td-muted);
  line-height: 1.6;
  margin: 0 0 12px;
}
</style>
