import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import type { AdminPermission } from '@tdcharge/shared';
import { canManageAdmin } from '../api/admin';
import { hasSessionPermission, loadSession } from '../api/http';
import AdminLayout from '../layout/AdminLayout.vue';
import LoginView from '../views/LoginView.vue';

const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'login',
    component: LoginView,
    meta: { public: true, title: '系统登录' },
  },
  {
    path: '/',
    component: AdminLayout,
    redirect: '/dashboard',
    children: [
      {
        path: 'dashboard',
        name: 'dashboard',
        component: () => import('../views/DashboardView.vue'),
        meta: { title: '设备动态看板', permission: 'dashboard:view' as AdminPermission },
      },
      {
        path: 'departments',
        name: 'departments',
        component: () => import('../views/DepartmentsView.vue'),
        meta: { title: '部门管理', permission: 'whitelist:manage' as AdminPermission },
      },
      {
        path: 'whitelist',
        name: 'whitelist',
        component: () => import('../views/WhitelistView.vue'),
        meta: { title: '员工白名单', permission: 'whitelist:manage' as AdminPermission },
      },
      {
        path: 'visitors',
        name: 'visitors',
        component: () => import('../views/VisitorsView.vue'),
        meta: { title: '外来访客充电', permission: 'visitor:manage' as AdminPermission },
      },
      {
        path: 'tariff',
        name: 'tariff',
        component: () => import('../views/TariffView.vue'),
        meta: { title: '光伏分时电价', permission: 'tariff:manage' as AdminPermission },
      },
      {
        path: 'reports',
        name: 'reports',
        component: () => import('../views/ReportsView.vue'),
        meta: { title: '月结报表', permission: 'report:view' as AdminPermission },
      },
      {
        path: 'orders',
        name: 'orders',
        component: () => import('../views/AbnormalOrdersView.vue'),
        meta: { title: '异常单核销', permission: 'order:settle' as AdminPermission },
      },
      {
        path: 'audit-logs',
        name: 'audit-logs',
        component: () => import('../views/AuditLogsView.vue'),
        meta: { title: '操作日志', permission: 'audit:view' as AdminPermission },
      },
      {
        path: 'rbac',
        name: 'rbac',
        component: () => import('../views/RbacView.vue'),
        meta: { title: '角色权限配置', permission: 'rbac:manage' as AdminPermission },
      },
    ],
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/dashboard',
  },
];

export const router = createRouter({
  history: createWebHistory('/'),
  routes,
});

router.beforeEach((to, _from, next) => {
  const session = loadSession();
  const isPublic = to.meta.public === true;

  if (isPublic) {
    next(session && canManageAdmin(session.role) ? '/dashboard' : undefined);
    return;
  }
  if (!session || !canManageAdmin(session.role)) {
    next('/login');
    return;
  }
  const requiredPermission = to.meta.permission as AdminPermission | undefined;
  if (requiredPermission && !hasSessionPermission(session, requiredPermission)) {
    next('/dashboard');
    return;
  }
  next();
});
