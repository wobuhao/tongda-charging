<template>
  <div class="login-shell">
    <section class="login-hero">
      <div class="hero-grid-bg" aria-hidden="true" />
      <div class="hero-inner">
        <div class="hero-badge">
          <span class="td-pulse-dot" />
          <span>TONGDA SOLAR-EV MICROGRID · 实时运行中</span>
        </div>

        <h1 class="hero-title">
          通达集团<br />
          <span class="hero-title__accent">光伏充电运营中台</span>
        </h1>
        <p class="hero-desc">
          3+1 智能计量断路器集控 · 10:00–16:00 光伏绿电自动分时结算 · 支持内部员工白名单与外来访客临时充电双通道。
        </p>

        <!-- 动态 SVG 能源拓扑示意 -->
        <div class="hero-topology" aria-hidden="true">
          <svg viewBox="0 0 460 170" fill="none">
            <defs>
              <linearGradient id="pvLine" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="#f59e0b" />
                <stop offset="100%" stop-color="#10b981" />
              </linearGradient>
            </defs>
            <!-- 光伏阵列 -->
            <rect x="16" y="34" width="110" height="96" rx="14" fill="rgba(245,158,11,0.12)" stroke="rgba(251,191,36,0.45)" />
            <text x="71" y="72" text-anchor="middle" fill="#fcd34d" font-size="13" font-weight="700">屋顶光伏</text>
            <text x="71" y="96" text-anchor="middle" fill="#fef3c7" font-size="18" font-weight="800">¥0.50/度</text>
            <text x="71" y="116" text-anchor="middle" fill="rgba(254,243,199,0.7)" font-size="11">10:00–16:00</text>

            <!-- 流动电流线 1 -->
            <path d="M126 82 H184" stroke="url(#pvLine)" stroke-width="3" stroke-dasharray="6 6" class="flow-path" />

            <!-- 4G 网关中枢 -->
            <rect x="184" y="34" width="104" height="96" rx="14" fill="rgba(16,185,129,0.14)" stroke="rgba(52,211,153,0.5)" />
            <text x="236" y="72" text-anchor="middle" fill="#6ee7b7" font-size="13" font-weight="700">USR-DR512</text>
            <text x="236" y="96" text-anchor="middle" fill="#ffffff" font-size="15" font-weight="800">4G 集控网关</text>
            <text x="236" y="116" text-anchor="middle" fill="rgba(209,250,229,0.7)" font-size="11">Modbus 01~04</text>

            <!-- 流动电流线 2 -->
            <path d="M288 82 H338" stroke="#34d399" stroke-width="3" stroke-dasharray="6 6" class="flow-path" />

            <!-- 充电桩集群 -->
            <rect x="338" y="20" width="106" height="124" rx="14" fill="rgba(255,255,255,0.07)" stroke="rgba(167,243,208,0.28)" />
            <text x="391" y="50" text-anchor="middle" fill="#d1fae5" font-size="12" font-weight="700">车棚桩群 (7kW)</text>
            <rect x="352" y="62" width="78" height="20" rx="6" fill="rgba(16,185,129,0.22)" />
            <text x="391" y="76" text-anchor="middle" fill="#6ee7b7" font-size="11" font-weight="700">01/02/03 在线</text>
            <rect x="352" y="90" width="78" height="20" rx="6" fill="rgba(56,189,248,0.18)" />
            <text x="391" y="104" text-anchor="middle" fill="#7dd3fc" font-size="11" font-weight="700">员工 + 访客</text>
            <text x="391" y="130" text-anchor="middle" fill="rgba(209,250,229,0.65)" font-size="10.5">15m 拔枪自动退差</text>
          </svg>
        </div>

        <div class="hero-metrics">
          <div class="hero-metric">
            <div class="hero-metric__val td-mono">3 + 1</div>
            <div class="hero-metric__label">装机与冷备断路器</div>
          </div>
          <div class="hero-metric">
            <div class="hero-metric__val td-mono">24h</div>
            <div class="hero-metric__label">光伏/市电无缝切片计费</div>
          </div>
          <div class="hero-metric">
            <div class="hero-metric__val td-mono">RBAC</div>
            <div class="hero-metric__label">细粒度权限与全操作审计</div>
          </div>
        </div>
      </div>
    </section>

    <section class="login-pane">
      <div class="login-card">
        <div class="login-card__head">
          <div class="login-logo">
            <svg viewBox="0 0 28 28" width="22" height="22" fill="none">
              <path d="M15.8 3.2L6.4 15.1h6.3l-1.4 9.7 9.9-12.2h-6.4l1-9.4z" fill="currentColor" />
            </svg>
          </div>
          <div>
            <h2 class="login-card__title">登录运营中台</h2>
            <p class="login-card__sub">请输入管理员账号或员工工号与密码</p>
          </div>
        </div>

        <el-form :model="form" label-position="top" @submit.prevent="submit">
          <el-form-item label="登录账号 / 工号">
            <el-input
              v-model="form.account"
              size="large"
              placeholder="如 admin 或 TD999"
              clearable
              @keyup.enter="submit"
            />
          </el-form-item>
          <el-form-item label="密码">
            <el-input
              v-model="form.password"
              size="large"
              type="password"
              show-password
              placeholder="请输入登录密码"
              @keyup.enter="submit"
            />
          </el-form-item>

          <el-button
            class="login-submit"
            type="primary"
            size="large"
            :loading="loading"
            @click="submit"
          >
            进入能源指挥舱
          </el-button>
        </el-form>

        <div class="quick-box">
          <div class="quick-box__title">快速填入演示账号（点击自动填充）</div>
          <div class="quick-pills">
            <button type="button" class="quick-pill quick-pill--super" @click="fill('admin', 'admin123')">
              <span class="quick-pill__role">超级管理员</span>
              <span class="quick-pill__acc td-mono">admin / admin123</span>
            </button>
            <button type="button" class="quick-pill" @click="fill('TD999', 'tdcharge-admin')">
              <span class="quick-pill__role">园区管理员</span>
              <span class="quick-pill__acc td-mono">TD999 / tdcharge-admin</span>
            </button>
            <button type="button" class="quick-pill" @click="fill('TD888', 'tdcharge-admin')">
              <span class="quick-pill__role">财务专员</span>
              <span class="quick-pill__acc td-mono">TD888 / tdcharge-admin</span>
            </button>
          </div>
        </div>
      </div>
    </section>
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
const form = reactive({ account: 'admin', password: '' });

function fill(account: string, password: string): void {
  form.account = account;
  form.password = password;
}

async function submit(): Promise<void> {
  if (loading.value) return;
  if (!form.account.trim() || !form.password) {
    ElMessage.warning('请输入账号与密码');
    return;
  }
  loading.value = true;
  try {
    const session = await adminLogin(form.account.trim(), form.password);
    if (!canManageAdmin(session.role)) {
      ElMessage.error('当前账号无后台访问权限');
      return;
    }
    saveSession(session);
    ElMessage.success(`欢迎回来，${session.empName}`);
    router.push('/dashboard');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '登录失败，请检查账号密码');
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.login-shell {
  min-height: 100vh;
  display: grid;
  grid-template-columns: minmax(420px, 1.15fr) minmax(380px, 0.85fr);
  background: #061812;
}

@media (max-width: 960px) {
  .login-shell {
    grid-template-columns: 1fr;
  }
  .login-hero {
    display: none;
  }
}

.login-hero {
  position: relative;
  overflow: hidden;
  background:
    radial-gradient(circle at 20% 20%, rgba(16, 185, 129, 0.28), transparent 48%),
    radial-gradient(circle at 82% 78%, rgba(245, 158, 11, 0.16), transparent 45%),
    linear-gradient(155deg, #061913 0%, #0b2d22 55%, #071e17 100%);
  padding: 52px 56px;
  display: flex;
  align-items: center;
  color: #ecfdf5;
}

.hero-grid-bg {
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(rgba(167, 243, 208, 0.05) 1px, transparent 1px),
    linear-gradient(90deg, rgba(167, 243, 208, 0.05) 1px, transparent 1px);
  background-size: 36px 36px;
  mask-image: radial-gradient(circle at center, black 40%, transparent 90%);
}

.hero-inner {
  position: relative;
  z-index: 1;
  max-width: 540px;
}

.hero-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 14px;
  border-radius: 999px;
  background: rgba(16, 185, 129, 0.15);
  border: 1px solid rgba(52, 211, 153, 0.35);
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: #a7f3d0;
  margin-bottom: 24px;
}

.hero-title {
  font-size: 40px;
  font-weight: 800;
  line-height: 1.18;
  margin: 0 0 16px;
  letter-spacing: -0.02em;
}

.hero-title__accent {
  background: linear-gradient(90deg, #34d399, #fcd34d);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
}

.hero-desc {
  color: rgba(209, 250, 229, 0.76);
  font-size: 14.5px;
  line-height: 1.75;
  margin: 0 0 28px;
}

.hero-topology {
  background: rgba(0, 0, 0, 0.25);
  border: 1px solid rgba(167, 243, 208, 0.14);
  border-radius: 16px;
  padding: 14px 12px;
  margin-bottom: 28px;
}

.hero-topology svg {
  width: 100%;
  height: auto;
  display: block;
}

.flow-path {
  animation: dash-flow 1.4s linear infinite;
}

@keyframes dash-flow {
  to {
    stroke-dashoffset: -24;
  }
}

.hero-metrics {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
}

.hero-metric {
  padding: 14px 16px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(167, 243, 208, 0.12);
}

.hero-metric__val {
  font-size: 20px;
  font-weight: 800;
  color: #fff;
}

.hero-metric__label {
  font-size: 12px;
  color: rgba(209, 250, 229, 0.68);
  margin-top: 4px;
}

.login-pane {
  background:
    radial-gradient(circle at 80% 10%, rgba(16, 185, 129, 0.12), transparent 45%),
    #f2f6f4;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 32px;
}

.login-card {
  width: 100%;
  max-width: 420px;
  background: #fff;
  border: 1px solid #e1ebe5;
  border-radius: 18px;
  padding: 34px 34px 30px;
  box-shadow: 0 24px 60px rgba(7, 27, 21, 0.12);
}

.login-card__head {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 26px;
}

.login-logo {
  width: 46px;
  height: 46px;
  border-radius: 13px;
  background: linear-gradient(135deg, #10b981, #075940);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 8px 20px rgba(10, 123, 88, 0.28);
}

.login-card__title {
  font-size: 21px;
  font-weight: 800;
  color: var(--td-ink);
  margin: 0;
}

.login-card__sub {
  font-size: 13px;
  color: var(--td-muted);
  margin: 3px 0 0;
}

.login-submit {
  width: 100%;
  margin-top: 6px;
  height: 44px;
  font-size: 15px;
  font-weight: 700;
  border-radius: 10px;
}

.quick-box {
  margin-top: 24px;
  padding-top: 18px;
  border-top: 1px dashed var(--td-line);
}

.quick-box__title {
  font-size: 12px;
  color: var(--td-muted);
  margin-bottom: 10px;
}

.quick-pills {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.quick-pill {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 12px;
  border-radius: 10px;
  border: 1px solid var(--td-line);
  background: #f8fbf9;
  cursor: pointer;
  transition: all 0.16s ease;
  font-family: inherit;
}

.quick-pill:hover {
  border-color: var(--td-green);
  background: var(--td-green-light);
}

.quick-pill--super {
  border-color: #fcd34d;
  background: #fffbeb;
}

.quick-pill--super:hover {
  border-color: #d97706;
  background: #fef3c7;
}

.quick-pill__role {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--td-ink);
}

.quick-pill__acc {
  font-size: 12px;
  color: var(--td-muted);
}
</style>
