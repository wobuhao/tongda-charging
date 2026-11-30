<template>
  <el-container class="layout">
    <el-aside width="244px" class="layout__aside">
      <div class="brand">
        <div class="brand__mark" aria-hidden="true">
          <svg viewBox="0 0 28 28" width="22" height="22" fill="none">
            <path d="M15.8 3.2L6.4 15.1h6.3l-1.4 9.7 9.9-12.2h-6.4l1-9.4z" fill="currentColor" />
          </svg>
        </div>
        <div class="brand__copy">
          <div class="brand__name">通达光伏充电</div>
          <div class="brand__sub">Solar-EV 运营中台</div>
        </div>
      </div>

      <div class="rail-status">
        <span class="td-pulse-dot" />
        <span>MySQL 实时在线</span>
        <span class="rail-status__tag">{{ tariffBadge.short }}</span>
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
            <span v-if="item.badge" class="rail-link__badge">{{ item.badge }}</span>
          </router-link>
        </div>
      </nav>

      <div class="rail-foot">
        <div class="rail-foot__card">
          <div class="rail-foot__row">
            <span class="rail-foot__label">光伏绿电时段</span>
            <span class="rail-foot__val td-mono">10:00–16:00</span>
          </div>
          <div class="rail-foot__row">
            <span class="rail-foot__label">局域网入口</span>
            <span class="rail-foot__val td-mono">:5174</span>
          </div>
        </div>
      </div>
    </el-aside>

    <el-container class="layout__body">
      <el-header class="layout__header" height="64px">
        <div class="header__left">
          <div class="header__crumb">
            <span class="header__crumb-root">通达集团</span>
            <span class="header__crumb-sep">/</span>
            <span class="header__crumb-curr">{{ currentTitle }}</span>
          </div>
        </div>

        <div class="header__right">
          <div class="header__pill" :class="tariffBadge.isPv ? 'header__pill--pv' : 'header__pill--grid'">
            <span class="header__pill-dot" />
            <span>{{ tariffBadge.label }}</span>
            <span class="td-mono">{{ clockText }}</span>
          </div>

          <div class="header__user">
            <div class="user-avatar">{{ avatarChar }}</div>
            <div class="user-meta">
              <div class="user-meta__name">{{ sessionName }}</div>
              <div class="user-meta__role">
                <span class="role-chip" :class="`role-chip--${session?.role?.toLowerCase() || 'admin'}`">
                  {{ roleText }}
                </span>
              </div>
            </div>
            <el-button class="logout-btn" size="small" plain @click="logout">退出</el-button>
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
  badge?: string;
}

const route = useRoute();
const router = useRouter();
const session = ref(loadSession());
const now = ref(new Date());
let clockTimer: ReturnType<typeof setInterval> | null = null;

const navGroups: Array<{ title: string; items: NavItem[] }> = [
  {
    title: '能源监控',
    items: [
      {
        path: '/dashboard',
        label: '设备动态看板',
        permission: 'dashboard:view',
        badge: 'LIVE',
        icon: '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2.5" y="3" width="6.5" height="6.5" rx="1.6"/><rect x="11" y="3" width="6.5" height="4.5" rx="1.6"/><rect x="11" y="9.5" width="6.5" height="7.5" rx="1.6"/><rect x="2.5" y="11.5" width="6.5" height="5.5" rx="1.6"/></svg>',
      },
      {
        path: '/tariff',
        label: '光伏分时电价',
        permission: 'tariff:manage',
        icon: '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="10" cy="10" r="3.6"/><path d="M10 2.2v2.1M10 15.7v2.1M2.2 10h2.1M15.7 10h2.1M4.5 4.5l1.5 1.5M14 14l1.5 1.5M15.5 4.5L14 6M6 14l-1.5 1.5"/></svg>',
      },
    ],
  },
  {
    title: '准入与运营',
    items: [
      {
        path: '/whitelist',
        label: '员工白名单',
        permission: 'whitelist:manage',
        icon: '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="7.5" cy="6.5" r="3"/><path d="M2.5 16c.5-2.8 2.5-4.3 5-4.3s4.5 1.5 5 4.3"/><path d="M13.5 9.5l1.6 1.6 2.9-3.2"/></svg>',
      },
      {
        path: '/visitors',
        label: '外来访客充电',
        permission: 'visitor:manage',
        badge: '开放',
        icon: '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2.5" y="4" width="15" height="12" rx="2.2"/><circle cx="7.2" cy="9.5" r="1.8"/><path d="M4.8 13.8c.5-1.4 1.4-2 2.4-2s1.9.6 2.4 2M12 8.5h3.5M12 11.5h2.5"/></svg>',
      },
      {
        path: '/reports',
        label: '月结财务报表',
        permission: 'report:view',
        icon: '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 16.5h14M5.5 13V9M10 13V5.5M14.5 13V7.5"/></svg>',
      },
      {
        path: '/orders',
        label: '异常单核销',
        permission: 'order:settle',
        icon: '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M10 3.2L17.4 16H2.6L10 3.2z"/><path d="M10 8v3.6M10 13.8h.01"/></svg>',
      },
    ],
  },
  {
    title: '系统与审计',
    items: [
      {
        path: '/rbac',
        label: '角色权限配置',
        permission: 'rbac:manage',
        icon: '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M10 2.5l6 2.4v4.7c0 3.9-2.5 6.8-6 8-3.5-1.2-6-4.1-6-8V4.9l6-2.4z"/><path d="M7.5 10l1.8 1.8 3.4-3.6"/></svg>',
      },
      {
        path: '/audit-logs',
        label: '操作日志',
        permission: 'audit:view',
        icon: '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="2.8" width="12" height="14.4" rx="2"/><path d="M7 7h6M7 10.2h6M7 13.4h4"/></svg>',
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
const sessionName = computed(() => {
  const current = session.value;
  return current ? `${current.empName} · ${current.empNo}` : '未登录';
});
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
    ? { isPv: true, short: '光伏 ¥0.50', label: '当前光伏绿电时段 · ¥0.50/度' }
    : { isPv: false, short: '市电 ¥0.90', label: '当前市电常规时段 · ¥0.90/度' };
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
    // 忽略瞬时刷新失败，保留本地会话
  }
}

function logout(): void {
  saveSession(null);
  ElMessage.success('已安全退出登录');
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
}

.layout__aside {
  background:
    radial-gradient(circle at 12% 8%, rgba(16, 185, 129, 0.2), transparent 46%),
    linear-gradient(180deg, var(--td-rail-bg) 0%, var(--td-rail-bg-2) 100%);
  border-right: 1px solid var(--td-rail-border);
  display: flex;
  flex-direction: column;
  color: #ecfdf5;
  user-select: none;
}

.brand {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 20px 18px 16px;
}

.brand__mark {
  width: 38px;
  height: 38px;
  border-radius: 11px;
  background: linear-gradient(135deg, #10b981 0%, #047857 100%);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 6px 18px rgba(16, 185, 129, 0.35);
  flex-shrink: 0;
}

.brand__name {
  font-size: 16px;
  font-weight: 800;
  letter-spacing: 0.02em;
  color: #fff;
}

.brand__sub {
  font-size: 11.5px;
  color: rgba(167, 243, 208, 0.72);
  margin-top: 2px;
}

.rail-status {
  margin: 0 14px 12px;
  padding: 8px 11px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(167, 243, 208, 0.12);
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
  color: rgba(236, 253, 245, 0.85);
}

.rail-status__tag {
  margin-left: auto;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(245, 158, 11, 0.18);
  color: #fcd34d;
  font-weight: 700;
  font-size: 11px;
}

.rail-nav {
  flex: 1;
  overflow-y: auto;
  padding: 6px 12px 12px;
}

.rail-group {
  margin-bottom: 16px;
}

.rail-group__title {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: rgba(167, 243, 208, 0.45);
  padding: 4px 10px 6px;
}

.rail-link {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  margin-bottom: 3px;
  border-radius: 10px;
  color: var(--td-rail-text);
  text-decoration: none;
  font-size: 13.5px;
  font-weight: 500;
  transition: all 0.18s ease;
  position: relative;
}

.rail-link:hover {
  color: #fff;
  background: rgba(255, 255, 255, 0.06);
}

.rail-link.is-active {
  color: #fff;
  background: linear-gradient(90deg, rgba(16, 185, 129, 0.28) 0%, rgba(16, 185, 129, 0.1) 100%);
  box-shadow: inset 3px 0 0 #34d399;
  font-weight: 700;
}

.rail-link__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  opacity: 0.9;
}

.rail-link__badge {
  margin-left: auto;
  font-size: 10px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(16, 185, 129, 0.24);
  color: #6ee7b7;
  letter-spacing: 0.04em;
}

.rail-foot {
  padding: 12px 14px 16px;
}

.rail-foot__card {
  padding: 11px 12px;
  border-radius: 10px;
  background: rgba(0, 0, 0, 0.22);
  border: 1px solid rgba(167, 243, 208, 0.1);
}

.rail-foot__row {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
  line-height: 1.8;
}

.rail-foot__label {
  color: rgba(167, 243, 208, 0.62);
}

.rail-foot__val {
  color: #d1fae5;
  font-weight: 700;
}

.layout__body {
  min-width: 0;
  background:
    radial-gradient(circle at 90% 0%, rgba(16, 185, 129, 0.07), transparent 36%),
    var(--td-bg);
}

.layout__header {
  background: rgba(255, 255, 255, 0.88);
  backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--td-line-soft);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 24px;
  gap: 16px;
}

.header__crumb {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
}

.header__crumb-root {
  color: var(--td-muted);
  font-weight: 500;
}

.header__crumb-sep {
  color: #b7c8bf;
}

.header__crumb-curr {
  color: var(--td-ink);
  font-weight: 800;
}

.header__right {
  display: flex;
  align-items: center;
  gap: 14px;
}

.header__pill {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 13px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 600;
}

.header__pill--pv {
  background: var(--td-solar-soft);
  color: #92400e;
  border: 1px solid #fde68a;
}

.header__pill--grid {
  background: var(--td-grid-soft);
  color: #075985;
  border: 1px solid #bae6fd;
}

.header__pill-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
}

.header__user {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-left: 14px;
  border-left: 1px solid var(--td-line-soft);
}

.user-avatar {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: linear-gradient(135deg, #0a7b58, #075940);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 800;
  font-size: 14px;
}

.user-meta__name {
  font-size: 13px;
  font-weight: 700;
  color: var(--td-ink);
  line-height: 1.2;
}

.user-meta__role {
  margin-top: 2px;
}

.role-chip {
  display: inline-block;
  font-size: 10.5px;
  font-weight: 700;
  padding: 1px 7px;
  border-radius: 999px;
}

.role-chip--super_admin {
  background: #fef3c7;
  color: #92400e;
}

.role-chip--admin {
  background: #e7f6f0;
  color: #065f46;
}

.role-chip--finance {
  background: #e0f2fe;
  color: #075985;
}

.role-chip--operator {
  background: #f3e8ff;
  color: #6b21a8;
}

.logout-btn {
  margin-left: 4px;
}

.layout__main {
  padding: 0;
  overflow-y: auto;
}
</style>
