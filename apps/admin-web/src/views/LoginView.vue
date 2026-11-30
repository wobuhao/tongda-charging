<template>
  <div class="login">
    <div class="login__card">
      <div class="login__brand">
        <span class="login__dot" />
        <div>
          <div class="login__name">通达光伏充电</div>
          <div class="login__sub">管理后台（方案 B）</div>
        </div>
      </div>

      <el-form :model="form" label-position="top" @submit.prevent>
        <el-form-item label="工号">
          <el-input v-model="form.empNo" placeholder="请输入工号，如 T00123" />
        </el-form-item>
        <el-form-item label="姓名">
          <el-input v-model="form.empName" placeholder="请输入姓名" />
        </el-form-item>
        <el-form-item label="密码">
          <el-input v-model="form.password" type="password" show-password placeholder="请输入密码" />
        </el-form-item>
        <el-alert
          type="info"
          :closable="false"
          title="仅 ADMIN / FINANCE 角色可登录后台"
          description="方案 B 骨架阶段登录接口为预留契约（/api/v1/auth/admin/login），待服务端补齐后即可联通。"
          show-icon
        />
        <el-button class="login__btn" type="primary" :loading="loading" @click="submit">登录</el-button>
      </el-form>
    </div>
  </div>
</template>

<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { adminLogin, canManageAdmin } from '../api/admin';
import { saveSession } from '../api/http';

const router = useRouter();
const loading = ref(false);
const form = reactive({ empNo: '', empName: '', password: '' });

async function submit(): Promise<void> {
  if (loading.value) return;
  if (!form.empNo.trim() || !form.empName.trim() || !form.password) {
    ElMessage.warning('请填写工号、姓名与密码');
    return;
  }
  loading.value = true;
  try {
    const session = await adminLogin(form.empNo.trim(), form.empName.trim(), form.password);
    if (!canManageAdmin(session.role)) {
      ElMessage.error('当前账号无后台访问权限');
      return;
    }
    saveSession(session);
    ElMessage.success('登录成功');
    router.push('/dashboard');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '登录失败，请稍后重试');
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.login {
  height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(160deg, #0b6e4f 0%, #08553c 100%);
}

.login__card {
  width: 380px;
  background: #fff;
  border-radius: 14px;
  padding: 28px 30px 32px;
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.18);
}

.login__brand {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 24px;
}

.login__dot {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: var(--td-green);
}

.login__name {
  font-size: 18px;
  font-weight: 700;
}

.login__sub {
  color: var(--td-muted);
  font-size: 12px;
}

.login__btn {
  width: 100%;
  margin-top: 18px;
}
</style>
