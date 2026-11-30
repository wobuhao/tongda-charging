import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { canManageAdmin } from '../api/admin';
import { loadSession } from '../api/http';
import AdminLayout from '../layout/AdminLayout.vue';
import LoginView from '../views/LoginView.vue';

/**
 * 路由表与登录鉴权守卫。
 * - /login 为公开路由，已登录管理员会被重定向至设备大盘
 * - 其余路由要求持有 ADMIN / FINANCE 角色的登录会话
 */
const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'login',
    component: LoginView,
    meta: { public: true, title: '登录' },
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
        meta: { title: '设备大盘' },
      },
      {
        path: 'whitelist',
        name: 'whitelist',
        component: () => import('../views/WhitelistView.vue'),
        meta: { title: '员工白名单' },
      },
      {
        path: 'tariff',
        name: 'tariff',
        component: () => import('../views/TariffView.vue'),
        meta: { title: '光伏分时电价' },
      },
      {
        path: 'reports',
        name: 'reports',
        component: () => import('../views/ReportsView.vue'),
        meta: { title: '月结报表' },
      },
      {
        path: 'orders',
        name: 'orders',
        component: () => import('../views/AbnormalOrdersView.vue'),
        meta: { title: '异常单核销' },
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
    next(session ? '/dashboard' : undefined);
    return;
  }
  if (!session || !canManageAdmin(session.role)) {
    next('/login');
    return;
  }
  next();
});
