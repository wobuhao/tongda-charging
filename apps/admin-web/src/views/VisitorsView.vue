<template>
  <div class="td-page">
    <div class="td-page__head">
      <div>
        <h2 class="td-page__title">外来访客充电管理</h2>
        <p class="td-page__desc">
          面向来访客户、供应商与临时物流车辆的对外开放配置：支持访客专属服务费定价、指定开放桩位、临时通行码放行与扫码鉴权。
        </p>
      </div>
      <div class="td-toolbar" style="margin-bottom: 0">
        <el-button type="warning" plain @click="openSimDialog">访客扫码模拟验证</el-button>
        <el-button type="primary" @click="openCreatePass">发放访客通行码</el-button>
      </div>
    </div>

    <!-- 策略配置 + 访客电价预览 -->
    <div class="visitor-grid">
      <div class="td-panel">
        <div class="td-panel__head">
          <div>
            <h3 class="td-panel__title">外来人员开放策略</h3>
            <span class="td-panel__sub">实时持久化至 MySQL，访客扫码下单时即时按此规则鉴权与计费</span>
          </div>
          <el-button type="primary" :loading="savingPolicy" @click="savePolicy">保存策略</el-button>
        </div>

        <el-form :model="policy" label-width="136px">
          <el-form-item label="允许外来人员充电">
            <el-switch v-model="policy.enabled" active-text="已开放对外扫码" inactive-text="仅限内部员工" />
          </el-form-item>

          <el-form-item label="准入核验方式">
            <el-radio-group v-model="policy.requirePassCode">
              <el-radio :value="false">自助扫码登记即充（手机号 + 姓名）</el-radio>
              <el-radio :value="true">必须持管理员发放的临时通行码</el-radio>
            </el-radio-group>
          </el-form-item>

          <el-form-item label="访客计费模式">
            <el-radio-group v-model="policy.pricingMode">
              <el-radio value="SURCHARGE">员工分时电价 + 访客服务费</el-radio>
              <el-radio value="FLAT">全天统一访客电价</el-radio>
            </el-radio-group>
          </el-form-item>

          <el-form-item v-if="policy.pricingMode === 'SURCHARGE'" label="访客附加服务费">
            <el-input-number v-model="surchargeYuan" :min="0" :max="5" :step="0.1" :precision="2" />
            <span class="field-hint">元 / 度（叠加在员工当前光伏/市电分时电价之上）</span>
          </el-form-item>

          <el-form-item v-else label="统一访客电价">
            <el-input-number v-model="flatPriceYuan" :min="0.1" :max="10" :step="0.1" :precision="2" />
            <span class="field-hint">元 / 度（全天 24 小时统一结算单价）</span>
          </el-form-item>

          <el-form-item label="访客默认预付金额">
            <el-input-number v-model="prepayYuan" :min="10" :max="500" :step="10" :precision="2" />
            <span class="field-hint">元（充电结束自动按实扣多退少不补）</span>
          </el-form-item>

          <el-form-item label="单日最长充电时长">
            <el-input-number v-model="policy.maxDailyHours" :min="1" :max="24" />
            <span class="field-hint">小时</span>
          </el-form-item>

          <el-form-item label="向访客开放的桩位">
            <el-checkbox-group v-model="policy.allowedChargerCodes">
              <el-checkbox v-for="c in chargerOptions" :key="c.chargerCode" :value="c.chargerCode">
                {{ c.chargerName }}（{{ c.chargerCode }}）
              </el-checkbox>
            </el-checkbox-group>
          </el-form-item>
        </el-form>
      </div>

      <div class="td-panel preview-panel">
        <div class="td-panel__head">
          <div>
            <h3 class="td-panel__title">访客端实时电价预览</h3>
            <span class="td-panel__sub">访客扫码后在小程序/H5看到的执行单价</span>
          </div>
          <el-tag :type="policy.enabled ? 'success' : 'info'">
            {{ policy.enabled ? '对外开放中' : '已关闭' }}
          </el-tag>
        </div>

        <div class="preview-slots">
          <div v-for="slot in livePreviewSlots" :key="slot.code + slot.start" class="slot-card">
            <div>
              <div class="slot-card__label">{{ slot.label }}</div>
              <div class="slot-card__time td-mono">{{ slot.start }} – {{ slot.end }}</div>
            </div>
            <div class="slot-card__price td-mono">¥{{ (slot.priceFen / 100).toFixed(2) }}<span>/度</span></div>
          </div>
        </div>

        <div class="preview-note">
          <div class="preview-note__row">
            <span>开放桩数</span>
            <strong class="td-mono">{{ policy.allowedChargerCodes.length }} 台</strong>
          </div>
          <div class="preview-note__row">
            <span>预付门槛</span>
            <strong class="td-mono">¥{{ prepayYuan.toFixed(2) }}</strong>
          </div>
          <div class="preview-note__row">
            <span>鉴权接口</span>
            <strong class="td-mono">POST /api/v1/visitor/auth</strong>
          </div>
        </div>
      </div>
    </div>

    <!-- 访客临时通行码列表 -->
    <div class="td-panel">
      <div class="td-panel__head">
        <div>
          <h3 class="td-panel__title">外来访客临时通行证（{{ passes.length }}）</h3>
          <span class="td-panel__sub">发放临时通行码后，访客扫码输入手机号与通行码即可授权充电</span>
        </div>
      </div>

      <div class="td-toolbar">
        <el-input
          v-model="passKeyword"
          placeholder="搜索通行码、访客姓名、手机号、单位或车牌..."
          clearable
          style="width: 280px"
          @keyup.enter="loadPasses"
          @clear="loadPasses"
        />
        <el-select v-model="passStatus" placeholder="全部状态" clearable style="width: 140px" @change="loadPasses">
          <el-option label="有效中" value="ACTIVE" />
          <el-option label="已过期" value="EXPIRED" />
          <el-option label="已撤销" value="REVOKED" />
        </el-select>
        <el-button @click="loadPasses">刷新列表</el-button>
      </div>

      <el-table :data="passes" v-loading="loadingPasses" stripe>
        <el-table-column label="通行码" width="130">
          <template #default="{ row }">
            <span class="pass-code td-mono" @click="copyCode(row.passCode)">{{ row.passCode }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="visitorName" label="访客姓名" width="110" />
        <el-table-column prop="phone" label="手机号" width="130">
          <template #default="{ row }"><span class="td-mono">{{ row.phone }}</span></template>
        </el-table-column>
        <el-table-column prop="companyName" label="来访单位" min-width="150" />
        <el-table-column prop="plateNo" label="车牌号" width="115">
          <template #default="{ row }">{{ row.plateNo || '-' }}</template>
        </el-table-column>
        <el-table-column label="限定桩位" width="120">
          <template #default="{ row }">
            <span class="td-mono">{{ row.allowedChargerCode || '不限(开放桩)' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="95">
          <template #default="{ row }">
            <el-tag :type="passTagType(row.status)">{{ passStatusText(row.status) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="有效期至" width="165">
          <template #default="{ row }">
            <span class="td-mono">{{ formatDateTime(row.expiresAt) }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="remark" label="来访备注" min-width="140" show-overflow-tooltip />
        <el-table-column label="操作" width="135" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="copyCode(row.passCode)">复制</el-button>
            <el-button
              v-if="row.status === 'ACTIVE'"
              link
              type="danger"
              @click="handleRevoke(row)"
            >
              撤销
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 发放访客通行码弹窗 -->
    <el-dialog v-model="createDialogVisible" title="发放外来访客临时充电通行码" width="500px" append-to-body align-center>
      <el-form :model="passForm" label-width="100px">
        <el-form-item label="访客姓名" required>
          <el-input v-model="passForm.visitorName" placeholder="如 王经理" />
        </el-form-item>
        <el-form-item label="手机号" required>
          <el-input v-model="passForm.phone" placeholder="11 位手机号，用于扫码核验" />
        </el-form-item>
        <el-form-item label="来访单位">
          <el-input v-model="passForm.companyName" placeholder="如 合作客户/物流公司名称" />
        </el-form-item>
        <el-form-item label="车牌号">
          <el-input v-model="passForm.plateNo" placeholder="选填，如 川AD88888" />
        </el-form-item>
        <el-form-item label="指定桩位">
          <el-select v-model="passForm.allowedChargerCode" clearable placeholder="不限（使用所有开放桩）" style="width: 100%">
            <el-option
              v-for="c in chargerOptions"
              :key="c.chargerCode"
              :label="`${c.chargerName}（${c.chargerCode}）`"
              :value="c.chargerCode"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="有效时长">
          <el-input-number v-model="passForm.validHours" :min="1" :max="168" />
          <span class="field-hint">小时（最长 7 天）</span>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="passForm.remark" placeholder="来访事由说明" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="creatingPass" @click="submitPass">立即生成通行码</el-button>
      </template>
    </el-dialog>

    <!-- 访客扫码鉴权模拟体验弹窗 -->
    <el-dialog v-model="simDialogVisible" title="外来访客扫码充电鉴权验证" width="520px" append-to-body align-center>
      <p class="sim-hint">
        模拟外来人员微信扫码后的真实接口调用（<code class="td-mono">POST /api/v1/visitor/auth</code>），验证放行规则与访客实时电价。
      </p>
      <el-form :model="simForm" label-width="96px">
        <el-form-item label="访客姓名" required>
          <el-input v-model="simForm.visitorName" placeholder="如 访客测试" />
        </el-form-item>
        <el-form-item label="手机号" required>
          <el-input v-model="simForm.phone" placeholder="如 13900008866" />
        </el-form-item>
        <el-form-item label="车牌号">
          <el-input v-model="simForm.plateNo" placeholder="选填，如 川AF00123" />
        </el-form-item>
        <el-form-item label="临时通行码">
          <el-input
            v-model="simForm.passCode"
            :placeholder="policy.requirePassCode ? '必填：输入上方有效通行码' : '当前为自助免码模式，选填'"
          />
        </el-form-item>
      </el-form>

      <div v-if="simResult" class="sim-result">
        <div class="sim-result__ok">验证通过！已签发 24 小时访客临时充电凭证（{{ simResult.profile.empNo }}）</div>
        <div class="sim-result__meta td-mono">
          可用桩位：{{ simResult.policy.allowedChargerCodes.join(', ') || '无' }} ｜ 预付 ¥{{
            (simResult.policy.prepayAmountFen / 100).toFixed(2)
          }}
        </div>
      </div>

      <template #footer>
        <el-button @click="simDialogVisible = false">关闭</el-button>
        <el-button type="primary" :loading="simLoading" @click="runVisitorSim">执行扫码鉴权测试</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { TariffSlot, VisitorPassDto, VisitorPolicyDto } from '@tdcharge/shared';
import {
  createVisitorPass,
  fetchAdminChargers,
  fetchVisitorPasses,
  fetchVisitorPolicy,
  revokeVisitorPass,
  testVisitorAuth,
  updateVisitorPolicy,
  type AdminChargerDto,
} from '../api/admin';
import { formatDateTime } from '../utils/format';

const chargerOptions = ref<AdminChargerDto[]>([]);
const previewSlots = ref<TariffSlot[]>([]);
const savingPolicy = ref(false);
const loadingPasses = ref(false);
const creatingPass = ref(false);
const passes = ref<VisitorPassDto[]>([]);
const passKeyword = ref('');
const passStatus = ref('');

const policy = reactive<VisitorPolicyDto>({
  enabled: true,
  requirePassCode: false,
  pricingMode: 'SURCHARGE',
  surchargeFen: 40,
  flatPriceFen: 120,
  prepayAmountFen: 5000,
  maxDailyHours: 6,
  allowedChargerCodes: ['TD-AC01', 'TD-AC02', 'TD-AC03'],
});

const surchargeYuan = computed({
  get: () => Number((policy.surchargeFen / 100).toFixed(2)),
  set: (v: number) => {
    policy.surchargeFen = Math.round((v || 0) * 100);
  },
});
const flatPriceYuan = computed({
  get: () => Number((policy.flatPriceFen / 100).toFixed(2)),
  set: (v: number) => {
    policy.flatPriceFen = Math.round((v || 0.1) * 100);
  },
});
const prepayYuan = computed({
  get: () => Number((policy.prepayAmountFen / 100).toFixed(2)),
  set: (v: number) => {
    policy.prepayAmountFen = Math.round((v || 10) * 100);
  },
});

const livePreviewSlots = computed<TariffSlot[]>(() => {
  if (policy.pricingMode === 'FLAT') {
    return [
      {
        code: 'VISITOR_FLAT',
        label: '外来访客全天统一电价',
        start: '00:00',
        end: '24:00',
        priceFen: policy.flatPriceFen,
      },
    ];
  }
  const base =
    previewSlots.value.length > 0
      ? previewSlots.value
      : [
          { code: 'PV', label: '光伏绿电优惠（访客）', start: '10:00', end: '16:00', priceFen: 50 + policy.surchargeFen },
          { code: 'GRID', label: '市电常规时段（访客）', start: '16:00', end: '10:00', priceFen: 90 + policy.surchargeFen },
        ];
  return base;
});

const createDialogVisible = ref(false);
const passForm = reactive({
  visitorName: '',
  phone: '',
  companyName: '',
  plateNo: '',
  allowedChargerCode: '',
  validHours: 24,
  remark: '',
});

const simDialogVisible = ref(false);
const simLoading = ref(false);
const simForm = reactive({
  visitorName: '王经理',
  phone: '13900008866',
  plateNo: '川AD99201',
  passCode: '',
});
const simResult = ref<Awaited<ReturnType<typeof testVisitorAuth>> | null>(null);

async function loadPolicyAndChargers(): Promise<void> {
  try {
    const [policyRes, chargerRes] = await Promise.all([fetchVisitorPolicy(), fetchAdminChargers()]);
    Object.assign(policy, policyRes.policy);
    previewSlots.value = policyRes.previewSlots;
    chargerOptions.value = chargerRes.items.filter((c) => c.opStatus !== 'SPARE');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '访客策略加载失败');
  }
}

async function loadPasses(): Promise<void> {
  loadingPasses.value = true;
  try {
    const res = await fetchVisitorPasses({
      keyword: passKeyword.value.trim() || undefined,
      status: passStatus.value || undefined,
    });
    passes.value = res.items;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '访客通行码加载失败');
  } finally {
    loadingPasses.value = false;
  }
}

async function savePolicy(): Promise<void> {
  savingPolicy.value = true;
  try {
    const res = await updateVisitorPolicy({
      ...policy,
      allowedChargerCodes: [...policy.allowedChargerCodes],
    });
    Object.assign(policy, res.policy);
    previewSlots.value = res.previewSlots;
    ElMessage.success('外来访客充电策略已保存并生效');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存失败');
  } finally {
    savingPolicy.value = false;
  }
}

function openCreatePass(): void {
  passForm.visitorName = '';
  passForm.phone = '';
  passForm.companyName = '';
  passForm.plateNo = '';
  passForm.allowedChargerCode = '';
  passForm.validHours = 24;
  passForm.remark = '';
  createDialogVisible.value = true;
}

async function submitPass(): Promise<void> {
  if (!passForm.visitorName.trim() || passForm.phone.trim().length < 6) {
    ElMessage.warning('请填写访客姓名和有效手机号');
    return;
  }
  creatingPass.value = true;
  try {
    const created = await createVisitorPass({
      visitorName: passForm.visitorName.trim(),
      phone: passForm.phone.trim(),
      companyName: passForm.companyName.trim(),
      plateNo: passForm.plateNo.trim() || null,
      allowedChargerCode: passForm.allowedChargerCode || null,
      validHours: passForm.validHours,
      remark: passForm.remark.trim(),
    });
    ElMessage.success(`通行码 ${created.passCode} 已生成`);
    createDialogVisible.value = false;
    await loadPasses();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '生成通行码失败');
  } finally {
    creatingPass.value = false;
  }
}

async function handleRevoke(row: VisitorPassDto): Promise<void> {
  try {
    await ElMessageBox.confirm(`确认撤销 ${row.visitorName} 的通行码 ${row.passCode}？`, '撤销确认', {
      type: 'warning',
    });
    await revokeVisitorPass(row.passCode);
    ElMessage.success('已撤销');
    await loadPasses();
  } catch {
    // 取消或报错已处理
  }
}

function copyCode(code: string): void {
  if (navigator.clipboard) {
    void navigator.clipboard.writeText(code);
    ElMessage.success(`已复制通行码 ${code}`);
  }
}

function openSimDialog(): void {
  simResult.value = null;
  const active = passes.value.find((p) => p.status === 'ACTIVE');
  if (active) {
    simForm.visitorName = active.visitorName;
    simForm.phone = active.phone;
    simForm.plateNo = active.plateNo || '';
    simForm.passCode = policy.requirePassCode ? active.passCode : '';
  }
  simDialogVisible.value = true;
}

async function runVisitorSim(): Promise<void> {
  simLoading.value = true;
  simResult.value = null;
  try {
    simResult.value = await testVisitorAuth({
      visitorName: simForm.visitorName.trim(),
      phone: simForm.phone.trim(),
      plateNo: simForm.plateNo.trim() || undefined,
      passCode: simForm.passCode.trim() || undefined,
    });
    ElMessage.success('访客扫码鉴权测试通过');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '访客鉴权被策略拦截');
  } finally {
    simLoading.value = false;
  }
}

function passStatusText(status: string): string {
  const map: Record<string, string> = { ACTIVE: '有效中', USED: '已使用', EXPIRED: '已过期', REVOKED: '已撤销' };
  return map[status] ?? status;
}

function passTagType(status: string): 'success' | 'info' | 'danger' | 'warning' {
  if (status === 'ACTIVE') return 'success';
  if (status === 'REVOKED') return 'danger';
  return 'info';
}

void loadPolicyAndChargers();
void loadPasses();
</script>

<style scoped>
.visitor-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(300px, 0.85fr);
  gap: 16px;
  margin-bottom: 18px;
}

@media (max-width: 1020px) {
  .visitor-grid {
    grid-template-columns: 1fr;
  }
}

.visitor-grid .td-panel {
  margin-bottom: 0;
}

.field-hint {
  margin-left: 10px;
  font-size: 12.5px;
  color: var(--td-muted);
}

.preview-slots {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-bottom: 16px;
}

.slot-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px;
  border-radius: 12px;
  background: linear-gradient(135deg, #f3faf7 0%, #fffbeb 100%);
  border: 1px solid #d9ebe2;
}

.slot-card__label {
  font-weight: 700;
  color: var(--td-ink);
}

.slot-card__time {
  font-size: 12px;
  color: var(--td-muted);
  margin-top: 2px;
}

.slot-card__price {
  font-size: 22px;
  font-weight: 800;
  color: var(--td-green);
}

.slot-card__price span {
  font-size: 12px;
  color: var(--td-muted);
  margin-left: 2px;
}

.preview-note {
  background: #f7faf8;
  border: 1px solid var(--td-line-soft);
  border-radius: 12px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.preview-note__row {
  display: flex;
  justify-content: space-between;
  font-size: 12.5px;
  color: var(--td-muted);
}

.preview-note__row strong {
  color: var(--td-ink);
}

.pass-code {
  display: inline-block;
  padding: 3px 9px;
  border-radius: 7px;
  background: #e7f6f0;
  color: #065f46;
  font-weight: 800;
  cursor: pointer;
  letter-spacing: 0.04em;
}

.pass-code:hover {
  background: #d1fae5;
}

.sim-hint {
  margin: 0 0 14px;
  color: var(--td-muted);
  font-size: 13px;
  line-height: 1.6;
}

.sim-result {
  padding: 12px 14px;
  border-radius: 10px;
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  margin-top: 8px;
}

.sim-result__ok {
  font-weight: 700;
  color: #065f46;
  margin-bottom: 4px;
}

.sim-result__meta {
  font-size: 12px;
  color: #047857;
}
</style>
