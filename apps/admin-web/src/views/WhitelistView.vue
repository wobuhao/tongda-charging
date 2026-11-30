<template>
  <div class="td-page">
    <h2 class="td-page__title">员工白名单</h2>
    <p class="td-page__desc">维护可扫码充电的员工白名单；支持按工号 / 姓名 / 部门检索与 CSV / XLSX 批量导入。</p>
    <el-alert
      type="info"
      :closable="false"
      show-icon
      style="margin-bottom: 12px"
      title="批量导入仅「姓名」与「手机号」为必填；工号、部门、角色可留空，系统将自动生成工号并填充默认部门（未分配部门）与默认角色（员工）。"
    />

    <div class="td-panel">
      <div class="td-toolbar">
        <el-input v-model="query.keyword" placeholder="工号 / 姓名 / 部门" clearable style="width: 220px" @keyup.enter="load" />
        <el-select v-model="query.deptName" placeholder="所属部门" clearable filterable style="width: 165px" @change="load">
          <el-option v-for="dept in departments" :key="dept.id" :label="dept.deptName" :value="dept.deptName" />
        </el-select>
        <el-select v-model="query.status" placeholder="状态" clearable style="width: 130px" @change="load">
          <el-option label="全部" value="" />
          <el-option label="已启用" value="ACTIVE" />
          <el-option label="已停用" value="DISABLED" />
        </el-select>
        <el-button type="primary" @click="load">查询</el-button>
        <el-button @click="openEditor(null)">新增员工</el-button>
        <el-upload :show-file-list="false" :auto-upload="false" accept=".csv,.xlsx" :on-change="onFileChange">
          <el-button>批量导入</el-button>
        </el-upload>
        <el-dropdown split-button type="primary" plain :disabled="downloadingTpl" @click="downloadTemplate('xlsx')" @command="downloadTemplate">
          下载导入模板
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="xlsx">下载 Excel 模板（.xlsx）</el-dropdown-item>
              <el-dropdown-item command="csv">下载 CSV 模板（.csv）</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>

      <el-table :data="items" v-loading="loading" stripe>
        <el-table-column prop="empNo" label="工号" width="120" />
        <el-table-column prop="empName" label="姓名" width="120" />
        <el-table-column prop="deptName" label="部门" min-width="140" />
        <el-table-column prop="phone" label="手机号" width="140" />
        <el-table-column prop="plateNo" label="车牌" width="120" />
        <el-table-column label="角色" width="100">
          <template #default="{ row }">{{ roleText(row.role) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="row.status === 'ACTIVE' ? 'success' : 'info'">
              {{ row.status === 'ACTIVE' ? '已启用' : '已停用' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="200" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openEditor(row)">编辑</el-button>
            <el-button v-if="row.status === 'ACTIVE'" link type="warning" @click="askDisable(row)">停用</el-button>
            <el-button v-if="canDeleteEmployee" link type="danger" @click="askPermanentDelete(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="editorVisible" :title="editingEmpNo ? '编辑员工' : '新增员工'" width="520px" append-to-body align-center>
      <el-form :model="form" label-width="90px">
        <el-form-item label="工号">
          <el-input v-model="form.empNo" :disabled="!!editingEmpNo" placeholder="如 T00123" />
        </el-form-item>
        <el-form-item label="姓名">
          <el-input v-model="form.empName" placeholder="员工姓名" />
        </el-form-item>
        <el-form-item label="手机号">
          <el-input v-model="form.phone" placeholder="11 位手机号" />
        </el-form-item>
        <el-form-item label="部门">
          <el-select
            v-model="form.deptName"
            placeholder="请选择所属部门（支持搜索或新输入）"
            filterable
            allow-create
            default-first-option
            clearable
            style="width: 100%"
          >
            <el-option
              v-for="dept in activeDepartments"
              :key="dept.id"
              :label="`${dept.deptName}（${dept.deptCode}）`"
              :value="dept.deptName"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="车牌">
          <el-input v-model="form.plateNo" placeholder="选填" />
        </el-form-item>
        <el-form-item label="角色">
          <el-select v-model="form.role" style="width: 100%">
            <el-option label="员工（EMPLOYEE）" value="EMPLOYEE" />
            <el-option label="外来访客（VISITOR）" value="VISITOR" />
            <el-option label="现场运维（OPERATOR）" value="OPERATOR" />
            <el-option label="财务专员（FINANCE）" value="FINANCE" />
            <el-option label="园区管理员（ADMIN）" value="ADMIN" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editorVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  createEmployee,
  deleteEmployeePermanently,
  disableEmployee,
  downloadWhitelistTemplate,
  fetchDepartments,
  fetchWhitelist,
  importWhitelist,
  updateEmployee,
  type EmployeeRecordDto,
} from '../api/admin';
import { hasSessionPermission, loadSession } from '../api/http';
import type { DepartmentDto, EmployeeRole, EmployeeStatus, UpsertEmployeeRequest } from '@tdcharge/shared';

const route = useRoute();
const items = ref<EmployeeRecordDto[]>([]);
const departments = ref<DepartmentDto[]>([]);
const loading = ref(false);
const saving = ref(false);
const downloadingTpl = ref(false);

const activeDepartments = computed(() => departments.value.filter((d) => d.status === 'ACTIVE'));
const canDeleteEmployee = computed(() => hasSessionPermission(loadSession(), 'whitelist:delete'));

const query = reactive<{ keyword: string; deptName: string; status: EmployeeStatus | '' }>({
  keyword: '',
  deptName: typeof route.query.deptName === 'string' ? route.query.deptName : '',
  status: '',
});

const editorVisible = ref(false);
const editingEmpNo = ref<string | null>(null);
const form = reactive<UpsertEmployeeRequest>({
  empNo: '',
  empName: '',
  phone: '',
  deptName: '',
  plateNo: null,
  role: 'EMPLOYEE',
  status: 'ACTIVE',
});

async function loadDepartments(): Promise<void> {
  try {
    const res = await fetchDepartments();
    departments.value = res.items;
  } catch {
    // 不阻断白名单主列表
  }
}

async function load(): Promise<void> {
  loading.value = true;
  try {
    const result = await fetchWhitelist({
      keyword: query.keyword.trim() || undefined,
      deptName: query.deptName || undefined,
      status: query.status || undefined,
    });
    items.value = result.items;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '白名单加载失败');
  } finally {
    loading.value = false;
  }
}

function openEditor(row: EmployeeRecordDto | null): void {
  editingEmpNo.value = row ? row.empNo : null;
  form.empNo = row?.empNo ?? '';
  form.empName = row?.empName ?? '';
  form.phone = row?.phone ?? '';
  form.deptName = row?.deptName ?? '';
  form.plateNo = row?.plateNo ?? null;
  form.role = row?.role ?? 'EMPLOYEE';
  form.status = row?.status ?? 'ACTIVE';
  editorVisible.value = true;
}

async function save(): Promise<void> {
  if (saving.value) return;
  if (!form.empNo.trim() || !form.empName.trim()) {
    ElMessage.warning('工号与姓名不能为空');
    return;
  }
  if (form.phone.trim().length < 6) {
    ElMessage.warning('请填写有效手机号');
    return;
  }
  const body: UpsertEmployeeRequest = {
    ...form,
    empNo: form.empNo.trim(),
    empName: form.empName.trim(),
    phone: form.phone.trim(),
    deptName: form.deptName.trim(),
    plateNo: form.plateNo && form.plateNo.trim() ? form.plateNo.trim() : null,
  };
  saving.value = true;
  try {
    if (editingEmpNo.value) await updateEmployee(editingEmpNo.value, body);
    else await createEmployee(body);
    ElMessage.success('保存成功');
    editorVisible.value = false;
    await load();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存失败');
  } finally {
    saving.value = false;
  }
}

async function askDisable(row: EmployeeRecordDto): Promise<void> {
  try {
    await ElMessageBox.confirm(`确认停用 ${row.empName}（${row.empNo}）？停用后该员工将无法扫码充电。`, '停用确认', {
      type: 'warning',
      confirmButtonText: '确认停用',
      cancelButtonText: '取消',
    });
  } catch {
    return;
  }
  try {
    await disableEmployee(row.empNo);
    ElMessage.success('已停用');
    await load();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '停用失败');
  }
}

async function askPermanentDelete(row: EmployeeRecordDto): Promise<void> {
  try {
    await ElMessageBox.confirm(
      `确认彻底删除员工 ${row.empName}（${row.empNo}）？此操作将从数据库永久移除该员工记录并写入审计日志，不可恢复！`,
      '超管删除确认',
      {
        type: 'error',
        confirmButtonText: '确认彻底删除',
        cancelButtonText: '取消',
      }
    );
  } catch {
    return;
  }
  try {
    await deleteEmployeePermanently(row.empNo);
    ElMessage.success(`已彻底删除员工 ${row.empName}（${row.empNo}）`);
    await load();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '删除失败');
  }
}

async function downloadTemplate(format: 'xlsx' | 'csv' = 'xlsx'): Promise<void> {
  if (downloadingTpl.value) return;
  downloadingTpl.value = true;
  try {
    const blob = await downloadWhitelistTemplate(format);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `通达员工白名单导入模板.${format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    ElMessage.success(`已下载 ${format.toUpperCase()} 导入模板（含示例行，填写后直接点「批量导入」即可）`);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '模板下载失败');
  } finally {
    downloadingTpl.value = false;
  }
}

async function onFileChange(uploadFile: { name: string; raw?: File }): Promise<void> {
  const file = uploadFile.raw;
  if (!file) return;
  const isXlsx = uploadFile.name.toLowerCase().endsWith('.xlsx');
  const content = isXlsx ? await readAsBase64(file) : await file.text();
  try {
    const result = await importWhitelist(uploadFile.name, content);
    if (result.rejected.length > 0) {
      const reasons = result.rejected
        .slice(0, 5)
        .map((r) => `第 ${r.row} 行（${r.empNo || '空工号'}）：${r.reason}`)
        .join('\n');
      await ElMessageBox.alert(
        `共 ${result.total} 行，成功导入 ${result.accepted} 条，跳过 ${result.rejected.length} 条：\n${reasons}`,
        '批量导入完成（存在部分跳过）',
        { type: 'warning' }
      );
    } else {
      ElMessage.success(`导入完成：共 ${result.total} 行，全部成功导入 ${result.accepted} 条`);
    }
    await load();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '导入失败');
  }
}

function readAsBase64(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve(result.includes(',') ? result.slice(result.indexOf(',') + 1) : result);
    };
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.readAsDataURL(file);
  });
}

function roleText(role: EmployeeRole): string {
  const map: Record<EmployeeRole, string> = {
    SUPER_ADMIN: '超级管理员',
    ADMIN: '园区管理员',
    FINANCE: '财务专员',
    OPERATOR: '现场运维',
    EMPLOYEE: '内部员工',
    VISITOR: '外来访客',
  };
  return map[role];
}

void loadDepartments();
void load();
</script>
