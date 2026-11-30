<template>
  <view class="wl">
    <view class="td-card">
      <view class="bar">
        <input v-model="keyword" class="bar__input" placeholder="工号 / 姓名 / 部门" @confirm="reload" />
        <view class="td-btn bar__btn" @tap="reload">查询</view>
      </view>
      <view class="filters">
        <view
          v-for="opt in statusOptions"
          :key="opt.value"
          class="chip"
          :class="{ 'chip--on': status === opt.value }"
          @tap="pickStatus(opt.value)"
        >
          {{ opt.label }}
        </view>
      </view>
      <view class="tools">
        <view class="td-btn td-btn--ghost tools__btn" @tap="openEditor(null)">新增员工</view>
        <view class="td-btn td-btn--ghost tools__btn" @tap="chooseImport">批量导入</view>
      </view>
    </view>

    <view v-for="row in items" :key="row.id" class="td-card emp">
      <view class="emp__top">
        <view>
          <view class="emp__name">{{ row.empName }}</view>
          <view class="td-muted">{{ row.empNo }} · {{ row.deptName || '未填写部门' }} · {{ row.phone }}</view>
        </view>
        <view class="pill" :class="row.status === 'ACTIVE' ? 'pill--pv' : 'pill--gray'">
          {{ row.status === 'ACTIVE' ? '已启用' : '已停用' }}
        </view>
      </view>
      <view class="emp__foot">
        <text class="td-muted">车牌 {{ row.plateNo || '—' }} · 角色 {{ roleText(row.role) }}</text>
        <view class="emp__links">
          <text class="link" @tap="openEditor(row)">编辑</text>
          <text v-if="row.status === 'ACTIVE'" class="link link--warn" @tap="askDisable(row)">停用</text>
        </view>
      </view>
    </view>

    <view v-if="!loading && items.length === 0" class="td-card">
      <view class="td-muted">未查询到白名单记录。</view>
    </view>
    <view v-if="loading" class="td-muted page__tip">加载中…</view>
    <view v-if="errorText" class="td-muted page__tip">{{ errorText }}</view>

    <view v-if="editing" class="modal">
      <view class="modal__mask" @tap="closeEditor" />
      <view class="modal__panel">
        <view class="modal__title">{{ editing.empNo ? '编辑员工' : '新增员工' }}</view>
        <view class="field">
          <text class="field__label">工号</text>
          <input v-model="form.empNo" class="field__input" :disabled="!!editing.empNo" placeholder="如 T00123" />
        </view>
        <view class="field">
          <text class="field__label">姓名</text>
          <input v-model="form.empName" class="field__input" placeholder="员工姓名" />
        </view>
        <view class="field">
          <text class="field__label">手机号</text>
          <input v-model="form.phone" class="field__input" type="number" placeholder="11 位手机号" />
        </view>
        <view class="field">
          <text class="field__label">部门</text>
          <input v-model="form.deptName" class="field__input" placeholder="所属部门" />
        </view>
        <view class="field">
          <text class="field__label">车牌</text>
          <input v-model="form.plateNo" class="field__input" placeholder="选填" />
        </view>
        <view class="field">
          <text class="field__label">角色</text>
          <view class="seg">
            <view
              v-for="opt in roleOptions"
              :key="opt.value"
              class="seg__item"
              :class="{ 'seg__item--on': form.role === opt.value }"
              @tap="form.role = opt.value"
            >
              {{ opt.label }}
            </view>
          </view>
        </view>
        <view class="modal__actions">
          <view class="td-btn td-btn--ghost modal__btn" @tap="closeEditor">取消</view>
          <view class="td-btn modal__btn" :class="{ 'td-btn--disabled': saving }" @tap="save">保存</view>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { reactive, ref } from 'vue';
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app';
import {
  createEmployee,
  disableEmployee,
  fetchWhitelist,
  importWhitelist,
  updateEmployee,
  type EmployeeRecordDto,
} from '../../../api/admin';
import { uniBridge } from '../../../api/client';
import type { EmployeeRole, EmployeeStatus, UpsertEmployeeRequest } from '@tdcharge/shared';

const statusOptions: { value: EmployeeStatus | ''; label: string }[] = [
  { value: '', label: '全部' },
  { value: 'ACTIVE', label: '已启用' },
  { value: 'DISABLED', label: '已停用' },
];

const roleOptions: { value: EmployeeRole; label: string }[] = [
  { value: 'EMPLOYEE', label: '员工' },
  { value: 'ADMIN', label: '管理员' },
  { value: 'FINANCE', label: '财务' },
];

const keyword = ref('');
const status = ref<EmployeeStatus | ''>('');
const items = ref<EmployeeRecordDto[]>([]);
const loading = ref(false);
const errorText = ref('');
const saving = ref(false);

const editing = ref<{ empNo: string | null } | null>(null);
const form = reactive<UpsertEmployeeRequest>({
  empNo: '',
  empName: '',
  phone: '',
  deptName: '',
  plateNo: null,
  role: 'EMPLOYEE',
  status: 'ACTIVE',
});

onShow(() => {
  void load();
});

onPullDownRefresh(async () => {
  await load();
  uniBridge().showToast({ title: '已刷新', icon: 'none' });
});

function pickStatus(value: EmployeeStatus | ''): void {
  status.value = value;
  void load();
}

function reload(): void {
  void load();
}

async function load(): Promise<void> {
  loading.value = true;
  errorText.value = '';
  try {
    const query = { keyword: keyword.value.trim(), status: status.value || undefined };
    const result = await fetchWhitelist(query);
    items.value = result.items;
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : '白名单加载失败';
  } finally {
    loading.value = false;
  }
}

function openEditor(row: EmployeeRecordDto | null): void {
  editing.value = { empNo: row ? row.empNo : null };
  if (row) {
    form.empNo = row.empNo;
    form.empName = row.empName;
    form.phone = row.phone;
    form.deptName = row.deptName;
    form.plateNo = row.plateNo;
    form.role = row.role;
    form.status = row.status;
  } else {
    form.empNo = '';
    form.empName = '';
    form.phone = '';
    form.deptName = '';
    form.plateNo = null;
    form.role = 'EMPLOYEE';
    form.status = 'ACTIVE';
  }
}

function closeEditor(): void {
  editing.value = null;
}

async function save(): Promise<void> {
  if (saving.value) return;
  const empNo = form.empNo.trim();
  const empName = form.empName.trim();
  const phone = form.phone.trim();
  if (!empNo || !empName) {
    uniBridge().showToast({ title: '工号与姓名不能为空', icon: 'none' });
    return;
  }
  if (phone.length < 6) {
    uniBridge().showToast({ title: '请填写有效手机号', icon: 'none' });
    return;
  }
  const body: UpsertEmployeeRequest = {
    empNo,
    empName,
    phone,
    deptName: form.deptName.trim(),
    plateNo: form.plateNo && form.plateNo.trim() ? form.plateNo.trim() : null,
    role: form.role,
    status: form.status,
  };
  saving.value = true;
  try {
    if (editing.value?.empNo) await updateEmployee(editing.value.empNo, body);
    else await createEmployee(body);
    uniBridge().showToast({ title: '保存成功', icon: 'success' });
    closeEditor();
    await load();
  } catch (error) {
    uniBridge().showToast({ title: error instanceof Error ? error.message : '保存失败', icon: 'none' });
  } finally {
    saving.value = false;
  }
}

function askDisable(row: EmployeeRecordDto): void {
  uniBridge().showModal({
    title: '停用确认',
    content: `确认停用 ${row.empName}（${row.empNo}）？停用后该员工将无法扫码充电。`,
    confirmText: '确认停用',
    cancelText: '取消',
    confirmColor: '#B25A1F',
    success: (res) => {
      if (res.confirm) void doDisable(row.empNo);
    },
  });
}

async function doDisable(empNo: string): Promise<void> {
  try {
    await disableEmployee(empNo);
    uniBridge().showToast({ title: '已停用', icon: 'success' });
    await load();
  } catch (error) {
    uniBridge().showToast({ title: error instanceof Error ? error.message : '停用失败', icon: 'none' });
  }
}

function chooseImport(): void {
  uniBridge().chooseMessageFile({
    count: 1,
    extension: ['csv', 'xlsx'],
    success: (res) => {
      const file = res.tempFiles[0];
      if (!file) return;
      const lower = file.name.toLowerCase();
      const encoding: 'utf-8' | 'base64' = lower.endsWith('.xlsx') ? 'base64' : 'utf-8';
      uniBridge().getFileSystemManager().readFile({
        filePath: file.path,
        encoding,
        success: (read) => void doImport(file.name, read.data),
        fail: (err) =>
          uniBridge().showToast({ title: err.errMsg ?? '文件读取失败', icon: 'none' }),
      });
    },
  });
}

async function doImport(fileName: string, content: string): Promise<void> {
  loading.value = true;
  try {
    const result = await importWhitelist(fileName, content);
    const rejected = result.rejected.length > 0 ? `，${result.rejected.length} 行被拒绝` : '';
    uniBridge().showModal({
      title: '导入完成',
      content: `共 ${result.total} 行，成功 ${result.accepted} 条${rejected}。`,
      showCancel: false,
      confirmText: '知道了',
      success: () => void load(),
    });
  } catch (error) {
    uniBridge().showToast({ title: error instanceof Error ? error.message : '导入失败', icon: 'none' });
  } finally {
    loading.value = false;
  }
}

function roleText(role: EmployeeRole): string {
  const map: Record<EmployeeRole, string> = {
    SUPER_ADMIN: '超管',
    ADMIN: '管理员',
    FINANCE: '财务',
    OPERATOR: '运维',
    EMPLOYEE: '员工',
    VISITOR: '访客',
  };
  return map[role];
}
</script>

<style scoped>
.wl {
  padding: 12rpx 0 60rpx;
}

.bar {
  display: flex;
  gap: 20rpx;
}

.bar__input {
  flex: 1;
  height: 84rpx;
  padding: 0 24rpx;
  border: 2rpx solid var(--td-line);
  border-radius: 16rpx;
  font-size: 28rpx;
}

.bar__btn {
  width: 160rpx;
  height: 84rpx;
  line-height: 84rpx;
  font-size: 28rpx;
}

.filters {
  display: flex;
  gap: 16rpx;
  margin-top: 24rpx;
}

.chip {
  padding: 10rpx 28rpx;
  border-radius: 999rpx;
  background: #f0f1f0;
  color: var(--td-muted);
  font-size: 26rpx;
}

.chip--on {
  background: var(--td-green-light);
  color: var(--td-green);
  font-weight: 600;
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

.pill--gray {
  background: #f0f1f0;
  color: var(--td-muted);
}

.emp__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 24rpx;
  padding-top: 20rpx;
  border-top: 2rpx solid var(--td-line);
}

.emp__links {
  display: flex;
  gap: 28rpx;
}

.link {
  color: var(--td-green);
  font-size: 26rpx;
  font-weight: 600;
}

.link--warn {
  color: var(--td-warn);
}

.page__tip {
  text-align: center;
  margin-top: 24rpx;
}

.modal {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 99;
}

.modal__mask {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(15, 25, 20, 0.45);
}

.modal__panel {
  position: absolute;
  left: 40rpx;
  right: 40rpx;
  top: 50%;
  transform: translateY(-50%);
  background: #ffffff;
  border-radius: 24rpx;
  padding: 40rpx;
}

.modal__title {
  font-size: 32rpx;
  font-weight: 700;
  margin-bottom: 24rpx;
}

.field {
  display: flex;
  align-items: center;
  margin-bottom: 18rpx;
}

.field__label {
  width: 140rpx;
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

.seg {
  flex: 1;
  display: flex;
  gap: 12rpx;
}

.seg__item {
  flex: 1;
  text-align: center;
  padding: 14rpx 0;
  border-radius: 14rpx;
  background: #f0f1f0;
  color: var(--td-muted);
  font-size: 26rpx;
}

.seg__item--on {
  background: var(--td-green-light);
  color: var(--td-green);
  font-weight: 600;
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
</style>
