<template>
  <div class="td-page">
    <h2 class="td-page__title">光伏分时电价</h2>
    <p class="td-page__desc">
      时段必须无缝且无重叠地覆盖全天 1440 分钟（支持跨午夜，如 16:00 → 10:00）；发布后立即对新订单生效。
    </p>

    <div class="td-panel">
      <div class="td-toolbar">
        <el-tag type="success">当前版本 v{{ versionNo ?? '—' }}</el-tag>
        <el-tag>默认预付 {{ yuanText(defaultPrepayFen) }}</el-tag>
        <el-tag type="info">时区 UTC+8</el-tag>
        <el-button v-if="!editing" type="primary" @click="startEdit">编辑新版本</el-button>
      </div>

      <el-table :data="displaySlots" stripe>
        <el-table-column prop="code" label="编码" width="100" />
        <el-table-column prop="label" label="档位名称" min-width="140" />
        <el-table-column label="时段" width="180">
          <template #default="{ row }">{{ row.start }} - {{ row.end }}</template>
        </el-table-column>
        <el-table-column label="单价" width="140">
          <template #default="{ row }">{{ fenToYuan(row.priceFen) }} 元/kWh</template>
        </el-table-column>
        <el-table-column label="绿电" width="90">
          <template #default="{ row }">
            <el-tag v-if="row.code === 'PV'" type="success">光伏</el-tag>
            <span v-else>—</span>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <div v-if="editing" class="td-panel">
      <div class="td-toolbar">
        <span class="td-page__desc" style="margin: 0">默认预付（元）</span>
        <el-input v-model="prepayYuan" style="width: 140px" placeholder="30.00" />
      </div>

      <el-table :data="draft" stripe>
        <el-table-column label="编码" width="130">
          <template #default="{ row }"><el-input v-model="row.code" placeholder="PV" /></template>
        </el-table-column>
        <el-table-column label="名称" min-width="150">
          <template #default="{ row }"><el-input v-model="row.label" placeholder="光伏优惠" /></template>
        </el-table-column>
        <el-table-column label="开始" width="130">
          <template #default="{ row }"><el-input v-model="row.start" placeholder="00:00" /></template>
        </el-table-column>
        <el-table-column label="结束" width="130">
          <template #default="{ row }"><el-input v-model="row.end" placeholder="23:59" /></template>
        </el-table-column>
        <el-table-column label="单价(元)" width="150">
          <template #default="{ row }"><el-input v-model="row.priceYuan" placeholder="0.60" /></template>
        </el-table-column>
        <el-table-column label="操作" width="90">
          <template #default="{ $index }">
            <el-button link type="danger" @click="removeSlot($index)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="td-toolbar" style="margin-top: 16px">
        <el-button @click="addSlot">新增档位</el-button>
        <el-button type="primary" :loading="saving" @click="save">发布新版本</el-button>
        <el-button @click="cancelEdit">取消</el-button>
      </div>

      <el-alert v-if="validationError" type="error" :closable="false" :title="validationError" show-icon />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { fetchTariff, updateTariff } from '../api/admin';
import { fenToYuan, yuanText } from '../utils/format';
import { validateTariffSlotsCoverage, type TariffSlot, type UpdateTariffRequest } from '@tdcharge/shared';

interface DraftSlot {
  code: string;
  label: string;
  start: string;
  end: string;
  priceYuan: string;
}

const activeSlots = ref<TariffSlot[]>([]);
const defaultPrepayFen = ref(3000);
const versionNo = ref<number | null>(null);

const editing = ref(false);
const saving = ref(false);
const validationError = ref('');
const draft = ref<DraftSlot[]>([]);
const prepayYuan = ref('30.00');

const displaySlots = computed<TariffSlot[]>(() =>
  editing.value
    ? draft.value.map((slot) => ({
        code: slot.code,
        label: slot.label,
        start: slot.start,
        end: slot.end,
        priceFen: yuanToFen(slot.priceYuan),
      }))
    : activeSlots.value
);

async function load(): Promise<void> {
  try {
    const result = await fetchTariff();
    const active = result.active;
    activeSlots.value = active ? active.timeSlots : [];
    defaultPrepayFen.value = active ? active.defaultPrepayFen : 3000;
    versionNo.value = active ? active.versionNo : null;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '电价配置加载失败');
  }
}

function startEdit(): void {
  draft.value = activeSlots.value.map((slot) => ({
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
  draft.value.push({ code: '', label: '', start: '00:00', end: '23:59', priceYuan: '0.00' });
}

function removeSlot(index: number): void {
  draft.value.splice(index, 1);
}

async function save(): Promise<void> {
  if (saving.value) return;
  const prepayFen = yuanToFen(prepayYuan.value);
  if (prepayFen < 100 || prepayFen > 50000) {
    validationError.value = '默认预付金额需在 1.00 ~ 500.00 元之间';
    return;
  }
  const slots: TariffSlot[] = [];
  for (let i = 0; i < draft.value.length; i++) {
    const slot = draft.value[i];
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

  try {
    await ElMessageBox.confirm('新版本发布后将立即对新订单生效，确认发布？', '发布确认', {
      type: 'warning',
      confirmButtonText: '确认发布',
      cancelButtonText: '取消',
    });
  } catch {
    return;
  }

  const body: UpdateTariffRequest = { defaultPrepayFen: prepayFen, timeSlots: slots };
  saving.value = true;
  try {
    await updateTariff(body);
    ElMessage.success('新版本已生效');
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

load();
</script>
