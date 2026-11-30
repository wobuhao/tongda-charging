<template>
  <el-container class="layout">
    <el-aside width="232px" class="layout__aside">
      <div class="brand">
        <div class="brand__mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none">
            <path d="M13.5 2.5L5.5 13h5.4l-1.2 8.5 8.8-10.7h-5.5l.5-8.3z" fill="currentColor" />
          </svg>
        </div>
        <div class="brand__copy">
          <div class="brand__name">通达光伏充电</div>
          <div class="brand__sub">SOLAR CONSOLE</div>
        </div>
      </div>

      <nav class="rail-nav" aria-label="主导航">
        <div v-for="group in visibleGroups" :key="group.title" class="rail-group">
          <div class="rail-group__title">{{ group.title }}</div>
          <router-link
            v-for="item in group.items"
            :key="item.path"
            :to="item.path"
            class="rail-link"
            :class="{ 'is-active': activePath === item.path }"
          >
            <span class="rail-link__icon" v-html="item.icon" />
            <span class="rail-link__label">{{ item.label }}</span>
            <span v-if="item.live" class="rail-link__dot" />
          </router-link>
        </div>
      </nav>

      <div class="rail-foot">
        <div class="rail-user">
          <div class="user-avatar">{{ avatarChar }}</div>
          <div class="user-meta">
            <div class="user-meta__name">{{ session?.empName || '未登录' }}</div>
            <div class="user-meta__role">{{ roleText }} · {{ session?.empNo }}</div>
          </div>
          <button type="button" class="icon-logout" title="退出登录" @click="logout">
            <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7">
              <path d="M12.5 14.5l4-4.5-4-4.5M16.2 10H7.5M10 3.5H5.2A1.7 1.7 0 0 0 3.5 5.2v9.6a1.7 1.7 0 0 0 1.7 1.7H10" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
        </div>
      </div>
    </el-aside>

    <el-container class="layout__body">
      <el-header class="layout__header" height="60px">
        <div class="header__crumb">
          <span class="header__crumb-root">通达集团</span>
          <span class="header__crumb-sep">/</span>
          <span class="header__crumb-curr">{{ currentTitle }}</span>
        </div>

        <div class="header__right">
          <div class="header__status">
            <span class="td-pulse-dot" />
            <span>{{ tariffBadge.label }}</span>
            <span class="header__divider" />
            <span class="td-mono header__clock">{{ clockText }}</span>
          </div>
        </div>
      </el-header>

      <el-main class="layout__main">
        <router-view />
      </el-main>
    </el-container>
  </el-container>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import type { AdminPermission } from '@tdcharge/shared';
import { fetchCurrentProfile } from '../api/admin';
import { hasSessionPermission, loadSession, saveSession } from '../api/http';

interface NavItem {
  path: string;
  label: string;
  permission: AdminPermission;
  icon: string;
  live?: boolean;
}

const route = useRoute();
const router = useRouter();
const session = ref(loadSession());
const now = ref(new Date());
let clockTimer: ReturnType<typeof setInterval> | null = null;

const navGroups: Array<{ title: string; items: NavItem[] }> = [
  {
    title: '监控',
    items: [
      {
        path: '/dashboard',
        label: '设备动态看板',
        permission: 'dashboard:view',
        live: true,
        icon: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65"><rect x="2.8" y="3" width="6.2" height="6.2" rx="1.7"/><rect x="11" y="3" width="6.2" height="4.4" rx="1.7"/><rect x="11" y="9.4" width="6.2" height="7.6" rx="1.7"/><rect x="2.8" y="11.2" width="6.2" height="5.8" rx="1.7"/></svg>',
      },
      {
        path: '/tariff',
        label: '光伏分时电价',
        permission: 'tariff:manage',
        icon: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65"><circle cx="10" cy="10" r="3.4"/><path d="M10 2.4v2M10 15.6v2M2.4 10h2M15.6 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4" stroke-linecap="round"/></svg>',
      },
    ],
  },
  {
    title: '运营',
    items: [
      {
        path: '/departments',
        label: '部门管理',
        permission: 'whitelist:manage',
        icon: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65"><rect x="7" y="2.8" width="6" height="4" rx="1.2"/><rect x="2.4" y="13.2" width="5.2" height="4" rx="1.2"/><rect x="12.4" y="13.2" width="5.2" height="4" rx="1.2"/><path d="M10 6.8v3.2M5 13.2V10h10v3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
      },
      {
        path: '/whitelist',
        label: '员工白名单',
        permission: 'whitelist:manage',
        icon: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65"><circle cx="7.6" cy="6.6" r="2.8"/><path d="M2.8 15.8c.5-2.6 2.4-4 4.8-4s4.3 1.4 4.8 4M13.5 9.6l1.5 1.5 2.7-3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
      },
      {
        path: '/visitors',
        label: '外来访客充电',
        permission: 'visitor:manage',
        icon: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65"><rect x="2.6" y="4.2" width="14.8" height="11.6" rx="2.4"/><circle cx="7.2" cy="9.5" r="1.7"/><path d="M4.9 13.5c.4-1.3 1.3-1.9 2.3-1.9s1.9.6 2.3 1.9M12 8.6h3.2M12 11.4h2.2" stroke-linecap="round"/></svg>',
      },
      {
        path: '/reports',
        label: '月结财务报表',
        permission: 'report:view',
        icon: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65"><path d="M3.2 16.2h13.6M5.8 13V9.2M10 13V5.6M14.2 13V7.6" stroke-linecap="round"/></svg>',
      },
      {
        path: '/orders',
        label: '异常单核销',
        permission: 'order:settle',
        icon: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65"><path d="M10 3.4L17.2 16H2.8L10 3.4z" stroke-linejoin="round"/><path d="M10 8.2v3.3M10 13.8h.01" stroke-linecap="round"/></svg>',
      },
    ],
  },
  {
    title: '治理',
    items: [
      {
        path: '/rbac',
        label: '角色权限配置',
        permission: 'rbac:manage',
        icon: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65"><path d="M10 2.6l5.8 2.3v4.6c0 3.8-2.4 6.6-5.8 7.8-3.4-1.2-5.8-4-5.8-7.8V4.9L10 2.6z" stroke-linejoin="round"/><path d="M7.6 10l1.7 1.7 3.2-3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
      },
      {
        path: '/audit-logs',
        label: '操作日志',
        permission: 'audit:view',
        icon: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65"><rect x="4" y="3" width="12" height="14" rx="2.2"/><path d="M7.2 7.2h5.6M7.2 10.2h5.6M7.2 13.2h3.6" stroke-linecap="round"/></svg>',
      },
    ],
  },
];

const visibleGroups = computed(() =>
  navGroups
    .map((g) => ({
      ...g,
      items: g.items.filter((item) => hasSessionPermission(session.value, item.permission)),
    }))
    .filter((g) => g.items.length > 0)
);

const activePath = computed(() => route.path);
const avatarChar = computed(() => (session.value?.empName || '管').slice(0, 1));
const roleText = computed(() => {
  const role = session.value?.role;
  if (role === 'SUPER_ADMIN') return '超级管理员';
  if (role === 'ADMIN') return '园区管理员';
  if (role === 'FINANCE') return '财务专员';
  if (role === 'OPERATOR') return '现场运维';
  return '员工';
});
const currentTitle = computed(() => {
  const title = route.meta.title;
  return typeof title === 'string' ? title : '运营中台';
});

const clockText = computed(() => {
  const d = now.value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
});

const tariffBadge = computed(() => {
  const h = now.value.getHours();
  const isPv = h >= 10 && h < 16;
  return isPv
    ? { label: '光伏绿电 · ¥0.50/度' }
    : { label: '市电时段 · ¥0.90/度' };
});

async function refreshSessionPermissions(): Promise<void> {
  const current = loadSession();
  if (!current) return;
  try {
    const profile = await fetchCurrentProfile();
    const updated = {
      ...current,
      empNo: profile.empNo,
      empName: profile.empName,
      role: profile.role,
      permissions: profile.permissions,
    };
    saveSession(updated);
    session.value = updated;
  } catch {
    // 保留现有会话
  }
}

function logout(): void {
  saveSession(null);
  ElMessage.success('已安全退出');
  router.push('/login');
}

onMounted(() => {
  void refreshSessionPermissions();
  clockTimer = setInterval(() => {
    now.value = new Date();
  }, 1000);
});

onUnmounted(() => {
  if (clockTimer) clearInterval(clockTimer);
});
</script>

<style scoped>
.layout {
  height: 100vh;
  overflow: hidden;
  background: var(--td-bg);
}

.layout__aside {
  background: rgba(255, 255, 255, 0.88);
  backdrop-filter: blur(16px);
  border-right: 1px solid var(--td-line-soft);
  display: flex;
  flex-direction: column;
  user-select: none;
}

.brand {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 20px 18px 18px;
}

.brand__mark {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: linear-gradient(145deg, #10b981 0%, #0b6e4f 100%);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 6px 16px rgba(13, 122, 90, 0.24);
  flex-shrink: 0;
}

.brand__name {
  font-size: 15px;
  font-weight: 800;
  letter-spacing: -0.01em;
  color: var(--td-ink);
}

.brand__sub {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.14em;
  color: var(--td-muted-2);
  margin-top: 2px;
}

.rail-nav {
  flex: 1;
  overflow-y: auto;
  padding: 4px 12px 12px;
}

.rail-group {
  margin-bottom: 18px;
}

.rail-group__title {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--td-muted-2);
  padding: 4px 12px 7px;
}

.rail-link {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  margin-bottom: 2px;
  border-radius: 10px;
  color: var(--td-ink-2);
  text-decoration: none;
  font-size: 13.5px;
  font-weight: 500;
  transition: all 0.2s cubic-bezier(0.22, 1, 0.36, 1);
  position: relative;
}

.rail-link:hover {
  color: var(--td-ink);
  background: rgba(15, 29, 24, 0.035);
}

.rail-link.is-active {
  color: var(--td-green-dark);
  background: var(--td-green-light);
  font-weight: 700;
}

.rail-link.is-active::before {
  content: "";
  position: absolute;
  left: 0;
  top: 9px;
  bottom: 9px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--td-green);
}

.rail-link__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  opacity: 0.78;
}

.rail-link.is-active .rail-link__icon {
  opacity: 1;
  color: var(--td-green);
}

.rail-link__dot {
  margin-left: auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--td-green-bright);
  box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.18);
}

.rail-foot {
  padding: 12px;
  border-top: 1px solid var(--td-line-soft);
}

.rail-user {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 12px;
  background: var(--td-surface-soft);
  border: 1px solid var(--td-line-soft);
}

.user-avatar {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: linear-gradient(145deg, #132c23, #0b6e4f);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 13px;
  flex-shrink: 0;
}

.user-meta {
  min-width: 0;
  flex: 1;
}

.user-meta__name {
  font-size: 13px;
  font-weight: 700;
  color: var(--td-ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.user-meta__role {
  font-size: 11px;
  color: var(--td-muted);
  margin-top: 1px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.icon-logout {
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--td-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 0.18s ease;
}

.icon-logout:hover {
  color: var(--td-danger);
  background: var(--td-danger-soft);
}

.layout__body {
  min-width: 0;
  background:
    radial-gradient(ellipse 65% 45% at 88% -8%, rgba(16, 185, 129, 0.06), transparent 65%),
    radial-gradient(ellipse 50% 40% at 10% 100%, rgba(217, 119, 6, 0.035), transparent 60%),
    var(--td-bg);
}

.layout__header {
  background: rgba(245, 247, 246, 0.72);
  backdrop-filter: blur(14px);
  border-bottom: 1px solid var(--td-line-soft);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 32px;
}

.header__crumb {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13.5px;
}

.header__crumb-root {
  color: var(--td-muted);
}

.header__crumb-sep {
  color: var(--td-muted-2);
}

.header__crumb-curr {
  color: var(--td-ink);
  font-weight: 700;
}

.header__status {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  padding: 6px 14px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.86);
  border: 1px solid var(--td-line-soft);
  box-shadow: var(--td-shadow-xs);
  font-size: 12.5px;
  font-weight: 500;
  color: var(--td-ink-2);
}

.header__divider {
  width: 1px;
  height: 12px;
  background: var(--td-line);
}

.header__clock {
  color: var(--td-ink);
  font-weight: 600;
}

.layout__main {
  padding: 0;
  overflow-y: auto;
}
</style>
