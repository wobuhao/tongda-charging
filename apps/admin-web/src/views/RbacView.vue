<template>
  <div class="td-page">
    <div class="td-page__head">
      <div>
        <h2 class="td-page__title">角色权限与后台账号配置</h2>
        <p class="td-page__desc">
          内置超级管理员 <strong>admin / admin123</strong>；修改角色权限后立即持久化至 MySQL 并同步生效，所有变更均写入操作日志。
        </p>
      </div>
      <div class="td-toolbar" style="margin-bottom: 0">
        <el-button type="primary" @click="openCreateAccount">新建后台账号</el-button>
        <el-button :loading="loading" @click="loadAll">刷新数据</el-button>
      </div>
    </div>

    <div class="rbac-grid">
      <!-- 左侧：角色列表 -->
      <div class="td-panel role-list-panel">
        <div class="td-panel__head">
          <h3 class="td-panel__title">系统角色（{{ roles.length }}）</h3>
        </div>
        <div class="role-cards">
          <button
            v-for="role in roles"
            :key="role.roleCode"
            type="button"
            class="role-item"
            :class="{ 'is-selected': selectedRoleCode === role.roleCode }"
            @click="selectRole(role)"
          >
            <div class="role-item__top">
              <span class="role-item__name">{{ role.roleName }}</span>
              <span class="role-item__code td-mono">{{ role.roleCode }}</span>
            </div>
            <div class="role-item__desc">{{ role.description }}</div>
            <div class="role-item__count">已授予 {{ role.permissions.length }} / {{ allPermissions.length }} 项权限</div>
          </button>
        </div>
      </div>

      <!-- 右侧：权限勾选矩阵 -->
      <div class="td-panel perm-panel" v-if="activeRole">
        <div class="td-panel__head">
          <div>
            <h3 class="td-panel__title">
              {{ activeRole.roleName }}（<span class="td-mono">{{ activeRole.roleCode }}</span>）权限矩阵
            </h3>
            <span class="td-panel__sub">最近更新：{{ formatDateTime(activeRole.updatedAt) }}</span>
          </div>
          <el-button
            type="primary"
            :loading="savingRole"
            @click="saveRolePermissions"
          >
            保存角色权限
          </el-button>
        </div>

        <el-alert
          v-if="activeRole.roleCode === 'SUPER_ADMIN'"
          type="warning"
          :closable="false"
          show-icon
          title="超级管理员默认拥有全部权限，系统会强制保留 rbac:manage 与 dashboard:view 防止锁死。"
          style="margin-bottom: 16px"
        />

        <div class="perm-groups">
          <div v-for="group in permissionGroups" :key="group.title" class="perm-group">
            <div class="perm-group__title">{{ group.title }}</div>
            <div class="perm-items">
              <label
                v-for="perm in group.items"
                :key="perm.code"
                class="perm-card"
                :class="{ 'is-checked': draftPermissions.includes(perm.code) }"
              >
                <el-checkbox
                  :model-value="draftPermissions.includes(perm.code)"
                  :disabled="
                    activeRole.roleCode === 'SUPER_ADMIN' &&
                    (perm.code === 'rbac:manage' || perm.code === 'dashboard:view')
                  "
                  @change="(val: boolean) => togglePermission(perm.code, val)"
                >
                  <span class="perm-card__name">{{ perm.label }}</span>
                </el-checkbox>
                <div class="perm-card__code td-mono">{{ perm.code }}</div>
                <div class="perm-card__desc">{{ perm.desc }}</div>
              </label>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 后台管理员账号列表 -->
    <div class="td-panel">
      <div class="td-panel__head">
        <div>
          <h3 class="td-panel__title">后台登录账号管理</h3>
          <span class="td-panel__sub">
            除此处独立后台账号外，员工白名单中角色为 ADMIN / FINANCE / OPERATOR 的员工仍可使用工号登录。
          </span>
        </div>
      </div>

      <el-table :data="accounts" v-loading="loading" stripe>
        <el-table-column prop="username" label="登录账号" min-width="130">
          <template #default="{ row }">
            <span class="td-mono" style="font-weight: 700">{{ row.username }}</span>
            <el-tag v-if="row.isBuiltin" size="small" type="warning" style="margin-left: 8px">内置超管</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="displayName" label="显示姓名" min-width="140" />
        <el-table-column label="所属角色" width="140">
          <template #default="{ row }">
            <el-tag :type="roleTagType(row.role)">{{ roleLabel(row.role) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="row.status === 'ACTIVE' ? 'success' : 'info'">
              {{ row.status === 'ACTIVE' ? '启用' : '已停用' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="最近登录时间" min-width="165">
          <template #default="{ row }">
            <span class="td-mono">{{ row.lastLoginAt ? formatDateTime(row.lastLoginAt) : '尚未登录' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="创建时间" min-width="165">
          <template #default="{ row }">
            <span class="td-mono">{{ formatDateTime(row.createdAt) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="160" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openEditAccount(row)">编辑 / 改密</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 新建 / 编辑后台账号弹窗 -->
    <el-dialog
      v-model="accountDialogVisible"
      :title="isEditingAccount ? `编辑后台账号 · ${accountForm.username}` : '新建后台账号'"
      width="480px"
      append-to-body
      align-center
    >
      <el-form :model="accountForm" label-width="92px">
        <el-form-item label="登录账号" required>
          <el-input
            v-model="accountForm.username"
            :disabled="isEditingAccount"
            placeholder="仅限字母/数字/下划线，如 ops_chen"
          />
        </el-form-item>
        <el-form-item label="显示姓名" required>
          <el-input v-model="accountForm.displayName" placeholder="如 陈运维" />
        </el-form-item>
        <el-form-item label="分配角色" required>
          <el-select v-model="accountForm.role" style="width: 100%" :disabled="editingBuiltin">
            <el-option label="超级管理员（SUPER_ADMIN）" value="SUPER_ADMIN" />
            <el-option label="园区管理员（ADMIN）" value="ADMIN" />
            <el-option label="财务专员（FINANCE）" value="FINANCE" />
            <el-option label="现场运维（OPERATOR）" value="OPERATOR" />
          </el-select>
        </el-form-item>
        <el-form-item label="账号状态">
          <el-radio-group v-model="accountForm.status" :disabled="editingBuiltin">
            <el-radio value="ACTIVE">启用</el-radio>
            <el-radio value="DISABLED">停用</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item :label="isEditingAccount ? '重置密码' : '初始密码'" :required="!isEditingAccount">
          <el-input
            v-model="accountForm.password"
            type="password"
            show-password
            :placeholder="isEditingAccount ? '留空则不修改原密码（至少 6 位）' : '请输入至少 6 位登录密码'"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="accountDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="savingAccount" @click="saveAccount">确认保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import {
  ADMIN_PERMISSIONS,
  type AdminAccountDto,
  type AdminPermission,
  type RolePermissionDto,
} from '@tdcharge/shared';
import {
  createAdminAccount,
  fetchAdminAccounts,
  fetchRoles,
  updateAdminAccount,
  updateRolePermissions,
} from '../api/admin';
import { formatDateTime } from '../utils/format';

const allPermissions = ADMIN_PERMISSIONS;
const permissionGroups: Array<{
  title: string;
  items: Array<{ code: AdminPermission; label: string; desc: string }>;
}> = [
  {
    title: '能源与设备控制',
    items: [
      { code: 'dashboard:view', label: '查看设备动态看板', desc: '实时遥测波形、功率、表底与心跳状态' },
      { code: 'charger:control', label: '应急拉合闸控制', desc: '通过 4G 下发远程分闸断电/合闸指令' },
      { code: 'tariff:manage', label: '光伏分时电价配置', desc: '查看与发布 24h 分时电价新版本' },
    ],
  },
  {
    title: '准入、访客与财务',
    items: [
      { code: 'whitelist:manage', label: '员工与部门管理', desc: '增删改部门、员工白名单及批量导入' },
      { code: 'whitelist:delete', label: '彻底删除员工', desc: '从数据库永久移除员工记录（默认仅超管拥有）' },
      { code: 'visitor:manage', label: '外来访客充电管理', desc: '配置访客开放策略、电价加价与临时通行码' },
      { code: 'report:view', label: '月结财务报表', desc: '查看月结分段电量汇总并导出 Excel/CSV' },
      { code: 'order:settle', label: '异常单核销退差', desc: '补录断网挂起单结束表底并触发退差' },
    ],
  },
  {
    title: '审计与系统安全',
    items: [
      { code: 'audit:view', label: '系统操作日志', desc: '检索全站操作留痕与变更前后 JSON 对比' },
      { code: 'rbac:manage', label: '角色权限与账号管理', desc: '动态调整各角色权限并维护后台账号' },
    ],
  },
];

const roles = ref<RolePermissionDto[]>([]);
const accounts = ref<AdminAccountDto[]>([]);
const loading = ref(false);
const savingRole = ref(false);
const savingAccount = ref(false);
const selectedRoleCode = ref<string>('SUPER_ADMIN');
const draftPermissions = ref<AdminPermission[]>([]);

const accountDialogVisible = ref(false);
const isEditingAccount = ref(false);
const editingBuiltin = ref(false);
const accountForm = reactive<{
  username: string;
  displayName: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'FINANCE' | 'OPERATOR';
  status: 'ACTIVE' | 'DISABLED';
  password: string;
}>({
  username: '',
  displayName: '',
  role: 'OPERATOR',
  status: 'ACTIVE',
  password: '',
});

const activeRole = computed(() => roles.value.find((r) => r.roleCode === selectedRoleCode.value) ?? null);

function selectRole(role: RolePermissionDto): void {
  selectedRoleCode.value = role.roleCode;
  draftPermissions.value = [...role.permissions];
}

function togglePermission(code: AdminPermission, checked: boolean): void {
  const next = new Set(draftPermissions.value);
  if (checked) next.add(code);
  else next.delete(code);
  draftPermissions.value = [...next];
}

async function loadAll(): Promise<void> {
  loading.value = true;
  try {
    const [roleRes, accRes] = await Promise.all([fetchRoles(), fetchAdminAccounts()]);
    roles.value = roleRes.items;
    accounts.value = accRes.items;
    const current = roles.value.find((r) => r.roleCode === selectedRoleCode.value) ?? roles.value[0];
    if (current) selectRole(current);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '加载角色与账号失败');
  } finally {
    loading.value = false;
  }
}

async function saveRolePermissions(): Promise<void> {
  if (!activeRole.value) return;
  savingRole.value = true;
  try {
    const updated = await updateRolePermissions(activeRole.value.roleCode, {
      permissions: draftPermissions.value,
    });
    roles.value = roles.value.map((r) => (r.roleCode === updated.roleCode ? updated : r));
    draftPermissions.value = [...updated.permissions];
    ElMessage.success(`已保存「${updated.roleName}」权限配置，立即生效`);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存角色权限失败');
  } finally {
    savingRole.value = false;
  }
}

function openCreateAccount(): void {
  isEditingAccount.value = false;
  editingBuiltin.value = false;
  accountForm.username = '';
  accountForm.displayName = '';
  accountForm.role = 'OPERATOR';
  accountForm.status = 'ACTIVE';
  accountForm.password = '';
  accountDialogVisible.value = true;
}

function openEditAccount(row: AdminAccountDto): void {
  isEditingAccount.value = true;
  editingBuiltin.value = row.isBuiltin;
  accountForm.username = row.username;
  accountForm.displayName = row.displayName;
  accountForm.role = row.role;
  accountForm.status = row.status;
  accountForm.password = '';
  accountDialogVisible.value = true;
}

async function saveAccount(): Promise<void> {
  if (!accountForm.username.trim() || !accountForm.displayName.trim()) {
    ElMessage.warning('请填写登录账号和显示姓名');
    return;
  }
  if (!isEditingAccount.value && accountForm.password.length < 6) {
    ElMessage.warning('新建账号初始密码至少 6 位');
    return;
  }
  if (isEditingAccount.value && accountForm.password && accountForm.password.length < 6) {
    ElMessage.warning('新密码至少 6 位');
    return;
  }
  savingAccount.value = true;
  try {
    const payload = {
      username: accountForm.username.trim(),
      displayName: accountForm.displayName.trim(),
      role: accountForm.role,
      status: accountForm.status,
      password: accountForm.password || undefined,
    };
    if (isEditingAccount.value) {
      await updateAdminAccount(payload.username, payload);
      ElMessage.success(`账号 ${payload.username} 已更新`);
    } else {
      await createAdminAccount(payload);
      ElMessage.success(`账号 ${payload.username} 创建成功`);
    }
    accountDialogVisible.value = false;
    await loadAll();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存账号失败');
  } finally {
    savingAccount.value = false;
  }
}

function roleLabel(role: string): string {
  const map: Record<string, string> = {
    SUPER_ADMIN: '超级管理员',
    ADMIN: '园区管理员',
    FINANCE: '财务专员',
    OPERATOR: '现场运维',
  };
  return map[role] ?? role;
}

function roleTagType(role: string): 'warning' | 'success' | 'info' | 'danger' {
  if (role === 'SUPER_ADMIN') return 'warning';
  if (role === 'ADMIN') return 'success';
  return 'info';
}

void loadAll();
</script>

<style scoped>
.rbac-grid {
  display: grid;
  grid-template-columns: 310px minmax(0, 1fr);
  gap: 16px;
  margin-bottom: 18px;
}

@media (max-width: 980px) {
  .rbac-grid {
    grid-template-columns: 1fr;
  }
}

.role-list-panel,
.perm-panel {
  margin-bottom: 0;
}

.role-cards {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.role-item {
  text-align: left;
  padding: 13px 14px;
  border-radius: 12px;
  border: 1px solid var(--td-line-soft);
  background: #f9fbfa;
  cursor: pointer;
  transition: all 0.16s ease;
  font-family: inherit;
}

.role-item:hover {
  border-color: var(--td-green);
  background: #f2faf6;
}

.role-item.is-selected {
  border-color: var(--td-green);
  background: linear-gradient(135deg, #e7f6f0, #f4fbf8);
  box-shadow: 0 4px 14px rgba(10, 123, 88, 0.12);
}

.role-item__top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 6px;
}

.role-item__name {
  font-weight: 800;
  font-size: 14.5px;
  color: var(--td-ink);
}

.role-item__code {
  font-size: 11px;
  color: var(--td-green);
  font-weight: 700;
}

.role-item__desc {
  font-size: 12px;
  color: var(--td-muted);
  line-height: 1.5;
}

.role-item__count {
  margin-top: 8px;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--td-ink-2);
}

.perm-groups {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.perm-group__title {
  font-size: 13px;
  font-weight: 800;
  color: var(--td-ink-2);
  margin-bottom: 10px;
  padding-left: 8px;
  border-left: 3px solid var(--td-green);
}

.perm-items {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 1260px) {
  .perm-items {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.perm-card {
  display: block;
  padding: 12px 14px;
  border-radius: 11px;
  border: 1px solid var(--td-line-soft);
  background: #fbfdfc;
  cursor: pointer;
  transition: all 0.15s ease;
}

.perm-card.is-checked {
  border-color: rgba(10, 123, 88, 0.45);
  background: #f0faf5;
}

.perm-card__name {
  font-weight: 700;
  color: var(--td-ink);
}

.perm-card__code {
  font-size: 11px;
  color: var(--td-green);
  margin: 4px 0 4px 22px;
}

.perm-card__desc {
  font-size: 12px;
  color: var(--td-muted);
  line-height: 1.45;
  margin-left: 22px;
}
</style>
