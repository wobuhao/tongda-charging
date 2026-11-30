<template>
  <el-container class="layout">
    <el-aside width="220px" class="layout__aside">
      <div class="brand">
        <span class="brand__dot" />
        <div>
          <div class="brand__name">通达光伏充电</div>
          <div class="brand__sub">方案 B 管理后台</div>
        </div>
      </div>
      <el-menu :default-active="activePath" router class="layout__menu">
        <el-menu-item index="/dashboard">设备大盘</el-menu-item>
        <el-menu-item index="/whitelist">员工白名单</el-menu-item>
        <el-menu-item index="/tariff">光伏分时电价</el-menu-item>
        <el-menu-item index="/reports">月结报表</el-menu-item>
        <el-menu-item index="/orders">异常单核销</el-menu-item>
      </el-menu>
    </el-aside>

    <el-container>
      <el-header class="layout__header">
        <div class="layout__crumb">{{ currentTitle }}</div>
        <div class="layout__user">
          <span class="layout__user-name">{{ sessionName }}</span>
          <el-tag size="small" type="success">{{ roleText }}</el-tag>
          <el-button link type="primary" @click="logout">退出登录</el-button>
        </div>
      </el-header>
      <el-main class="layout__main">
        <router-view />
      </el-main>
    </el-container>
  </el-container>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { loadSession, saveSession } from '../api/http';

const route = useRoute();
const router = useRouter();

const session = ref(loadSession());

const activePath = computed(() => route.path);
const sessionName = computed(() => {
  const current = session.value;
  return current ? `${current.empName}（${current.empNo}）` : '未登录';
});
const roleText = computed(() => {
  const role = session.value?.role;
  if (role === 'ADMIN') return '管理员';
  if (role === 'FINANCE') return '财务';
  return '员工';
});
const currentTitle = computed(() => {
  const title = route.meta.title;
  return typeof title === 'string' ? title : '管理后台';
});

function logout(): void {
  saveSession(null);
  ElMessage.success('已退出登录');
  router.push('/login');
}
</script>

<style scoped>
.layout {
  height: 100vh;
}

.layout__aside {
  background: #fff;
  border-right: 1px solid var(--td-line);
  display: flex;
  flex-direction: column;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 20px 18px;
  border-bottom: 1px solid var(--td-line);
}

.brand__dot {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: var(--td-green);
}

.brand__name {
  font-weight: 700;
}

.brand__sub {
  color: var(--td-muted);
  font-size: 12px;
}

.layout__menu {
  border-right: none;
  flex: 1;
}

.layout__header {
  background: #fff;
  border-bottom: 1px solid var(--td-line);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.layout__crumb {
  font-weight: 600;
}

.layout__user {
  display: flex;
  align-items: center;
  gap: 12px;
}

.layout__user-name {
  color: var(--td-muted);
}

.layout__main {
  background: var(--td-bg);
  padding: 0;
}
</style>
