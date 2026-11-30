<template>
  <div class="td-page">
    <div class="td-page__head">
      <div>
        <h2 class="td-page__title">部门管理</h2>
        <p class="td-page__desc">
          维护通达集团组织部门；新增/编辑员工时可直接下拉选择部门，部门更名将自动同步关联员工，变更全程写入操作日志。
        </p>
      </div>
      <div class="td-toolbar" style="margin-bottom: 0">
        <el-button type="primary" @click="openEditor(null)">新增部门</el-button>
        <el-button :loading="loading" @click="load">刷新</el-button>
      </div>
    </div>

    <div class="td-kpi-grid">
      <div class="td-kpi">
        <div class="td-kpi__label"><span>部门总数</span></div>
        <div class="td-kpi__value td-mono">{{ items.length }}<span class="td-kpi__unit">个</span></div>
        <div class="td-kpi__foot"><span>持久化存储于 departments 表</span></div>
      </div>
      <div class="td-kpi">
        <div class="td-kpi__label"><span>启用中部门</span></div>
        <div class="td-kpi__value td-mono">{{ activeCount }}<span class="td-kpi__unit">个</span></div>
        <div class="td-kpi__foot"><span>可在员工白名单下拉选择</span></div>
      </div>
      <div class="td-kpi">
        <div class="td-kpi__label"><span>关联员工总数</span></div>
        <div class="td-kpi__value td-mono">{{ totalEmployees }}<span class="td-kpi__unit">人</span></div>
        <div class="td-kpi__foot"><span>实时统计各部门在册人数</span></div>
      </div>
      <div class="td-kpi">
        <div class="td-kpi__label"><span>待分配部门人数</span></div>
        <div class="td-kpi__value td-mono">{{ unassignedCount }}<span class="td-kpi__unit">人</span></div>
        <div class="td-kpi__foot"><span>批量导入留空部门默认归属</span></div>
      </div>
    </div>

    <div class="td-panel">
      <div class="td-toolbar">
        <el-input
          v-model="query.keyword"
          placeholder="搜索部门编码、部门名称或负责人..."
          clearable
          style="width: 260px"
          @keyup.enter="load"
          @clear="load"
        />
        <el-select v-model="query.status" placeholder="全部状态" clearable style="width: 140px" @change="load">
          <el-option label="已启用" value="ACTIVE" />
          <el-option label="已停用" value="DISABLED" />
        </el-select>
        <el-button type="primary" plain @click="load">查询</el-button>
      </div>

      <el-table :data="items" v-loading="loading" stripe>
        <el-table-column prop="deptCode" label="部门编码" width="150">
          <template #default="{ row }">
            <span class="td-mono" style="font-weight: 700">{{ row.deptCode }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="deptName" label="部门名称" min-width="150">
          <template #default="{ row }">
            <span style="font-weight: 700; color: var(--td-ink)">{{ row.deptName }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="leaderName" label="负责人" width="110">
          <template #default="{ row }">{{ row.leaderName || '-' }}</template>
        </el-table-column>
        <el-table-column prop="phone" label="联系电话" width="135">
          <template #default="{ row }"><span class="td-mono">{{ row.phone || '-' }}</span></template>
        </el-table-column>
        <el-table-column label="部门人数" width="115">
          <template #default="{ row }">
            <button type="button" class="emp-count-pill td-mono" @click="goWhitelist(row.deptName)">
              {{ row.employeeCount }} 人
            </button>
          </template>
        </el-table-column>
        <el-table-column prop="sortOrder" label="排序" width="80">
          <template #default="{ row }"><span class="td-mono">{{ row.sortOrder }}</span></template>
        </el-table-column>
        <el-table-column label="状态" width="95">
          <template #default="{ row }">
            <el-tag :type="row.status === 'ACTIVE' ? 'success' : 'info'">
              {{ row.status === 'ACTIVE' ? '已启用' : '已停用' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="remark" label="备注说明" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">{{ row.remark || '-' }}</template>
        </el-table-column>
        <el-table-column label="操作" width="155" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openEditor(row)">编辑</el-button>
            <el-button link type="danger" @click="askDelete(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog
      v-model="dialogVisible"
      :title="editingId ? '编辑部门' : '新增部门'"
      width="500px"
      append-to-body
      align-center
    >
      <el-form :model="form" label-width="90px">
        <el-form-item label="部门编码" required>
          <el-input v-model="form.deptCode" placeholder="如 DEPT_QA（字母/数字/下划线）" />
        </el-form-item>
        <el-form-item label="部门名称" required>
          <el-input v-model="form.deptName" placeholder="如 品控部" />
        </el-form-item>
        <el-form-item label="负责人">
          <el-input v-model="form.leaderName" placeholder="选填，部门负责人姓名" />
        </el-form-item>
        <el-form-item label="联系电话">
          <el-input v-model="form.phone" placeholder="选填，负责人电话" />
        </el-form-item>
        <el-form-item label="排序权重">
          <el-input-number v-model="form.sortOrder" :min="0" :max="9999" />
        </el-form-item>
        <el-form-item label="状态">
          <el-radio-group v-model="form.status">
            <el-radio value="ACTIVE">启用</el-radio>
            <el-radio value="DISABLED">停用</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.remark" placeholder="选填，部门职责说明" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { DepartmentDto, EmployeeStatus } from '@tdcharge/shared';
import { createDepartment, deleteDepartment, fetchDepartments, updateDepartment } from '../api/admin';

const router = useRouter();
const items = ref<DepartmentDto[]>([]);
const loading = ref(false);
const saving = ref(false);
const query = reactive<{ keyword: string; status: EmployeeStatus | '' }>({ keyword: '', status: '' });

const dialogVisible = ref(false);
const editingId = ref<number | null>(null);
const form = reactive<{
  deptCode: string;
  deptName: string;
  leaderName: string;
  phone: string;
  sortOrder: number;
  status: EmployeeStatus;
  remark: string;
}>({
  deptCode: '',
  deptName: '',
  leaderName: '',
  phone: '',
  sortOrder: 60,
  status: 'ACTIVE',
  remark: '',
});

const activeCount = computed(() => items.value.filter((d) => d.status === 'ACTIVE').length);
const totalEmployees = computed(() => items.value.reduce((acc, d) => acc + d.employeeCount, 0));
const unassignedCount = computed(
  () => items.value.find((d) => d.deptName === '未分配部门')?.employeeCount ?? 0
);

async function load(): Promise<void> {
  loading.value = true;
  try {
    const res = await fetchDepartments({
      keyword: query.keyword.trim() || undefined,
      status: query.status || undefined,
    });
    items.value = res.items;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '部门列表加载失败');
  } finally {
    loading.value = false;
  }
}

function openEditor(row: DepartmentDto | null): void {
  editingId.value = row ? row.id : null;
  form.deptCode = row?.deptCode ?? '';
  form.deptName = row?.deptName ?? '';
  form.leaderName = row?.leaderName ?? '';
  form.phone = row?.phone ?? '';
  form.sortOrder = row?.sortOrder ?? 60;
  form.status = row?.status ?? 'ACTIVE';
  form.remark = row?.remark ?? '';
  dialogVisible.value = true;
}

async function save(): Promise<void> {
  if (saving.value) return;
  if (form.deptCode.trim().length < 2 || !form.deptName.trim()) {
    ElMessage.warning('请填写部门编码（至少 2 位）与部门名称');
    return;
  }
  saving.value = true;
  try {
    const payload = {
      deptCode: form.deptCode.trim(),
      deptName: form.deptName.trim(),
      leaderName: form.leaderName.trim(),
      phone: form.phone.trim() || null,
      sortOrder: form.sortOrder,
      status: form.status,
      remark: form.remark.trim(),
    };
    if (editingId.value) {
      await updateDepartment(editingId.value, payload);
      ElMessage.success('部门信息已更新');
    } else {
      await createDepartment(payload);
      ElMessage.success('部门创建成功');
    }
    dialogVisible.value = false;
    await load();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存部门失败');
  } finally {
    saving.value = false;
  }
}

async function askDelete(row: DepartmentDto): Promise<void> {
  try {
    await ElMessageBox.confirm(`确认删除部门「${row.deptName}」（${row.deptCode}）？`, '删除确认', {
      type: 'warning',
      confirmButtonText: '确认删除',
      cancelButtonText: '取消',
    });
  } catch {
    return;
  }
  try {
    await deleteDepartment(row.id);
    ElMessage.success('部门已删除');
    await load();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '删除失败');
  }
}

function goWhitelist(deptName: string): void {
  void router.push({ path: '/whitelist', query: { deptName } });
}

void load();
</script>

<style scoped>
.emp-count-pill {
  border: 1px solid rgba(13, 122, 90, 0.22);
  background: var(--td-green-light);
  color: var(--td-green-dark);
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.18s ease;
}

.emp-count-pill:hover {
  background: var(--td-green);
  color: #fff;
}
</style>
