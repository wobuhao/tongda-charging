<template>
  <div class="login-stage">
    <!-- 柔光氛围背景与极简轨道动画 -->
    <div class="aurora aurora--emerald" aria-hidden="true" />
    <div class="aurora aurora--gold" aria-hidden="true" />

    <svg class="orbital-bg" viewBox="0 0 1440 900" fill="none" aria-hidden="true">
      <circle cx="720" cy="450" r="320" stroke="rgba(13,122,90,0.07)" stroke-width="1" />
      <circle cx="720" cy="450" r="450" stroke="rgba(13,122,90,0.055)" stroke-width="1" stroke-dasharray="3 9" class="orbit-spin-slow" />
      <circle cx="720" cy="450" r="590" stroke="rgba(198,124,31,0.05)" stroke-width="1" />
      <!-- 沿轨道游走的能量光点 -->
      <g class="orbit-spin-med">
        <circle cx="720" cy="130" r="4" fill="#10b981" opacity="0.7" />
        <circle cx="720" cy="130" r="11" fill="#10b981" opacity="0.14" />
      </g>
      <g class="orbit-spin-rev">
        <circle cx="1170" cy="450" r="3.5" fill="#d97706" opacity="0.65" />
        <circle cx="1170" cy="450" r="10" fill="#d97706" opacity="0.12" />
      </g>
    </svg>

    <!-- 顶部极简品牌栏 -->
    <header class="stage-top">
      <div class="stage-brand">
        <span class="stage-brand__dot" />
        <span>TONGDA SOLAR-EV</span>
      </div>
      <div class="stage-meta td-mono">
        <span>3+1 集控桩群</span>
        <span class="meta-sep">·</span>
        <span>光伏分时计费</span>
      </div>
    </header>

    <!-- 居中悬浮毛玻璃登录卡片 -->
    <main class="stage-center">
      <div class="sanctuary">
        <div class="sanctuary__head">
          <div class="emblem">
            <div class="emblem__halo" />
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
              <path d="M13.5 2.5L5.5 13h5.4l-1.2 8.5 8.8-10.7h-5.5l.5-8.3z" fill="currentColor" />
            </svg>
          </div>
          <h1 class="sanctuary__title">通达光伏充电</h1>
          <p class="sanctuary__sub">智慧园区能源运营中台</p>
        </div>

        <el-form :model="form" label-position="top" class="sanctuary__form" @submit.prevent="submit">
          <el-form-item label="账号">
            <el-input
              v-model="form.account"
              size="large"
              placeholder="管理员账号或员工工号"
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

          <button type="submit" class="lux-btn" :disabled="loading">
            <span class="lux-btn__sheen" aria-hidden="true" />
            <span>{{ loading ? '正在验证身份…' : '登录系统' }}</span>
            <svg v-if="!loading" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9">
              <path d="M4.5 10h11M11 5.5L15.5 10 11 14.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
        </el-form>

        <div class="sanctuary__foot">
          <span class="foot-hint">快速填充：</span>
          <button type="button" class="ghost-link" @click="fill('admin', 'admin123')">超管 admin</button>
          <span class="foot-dot">·</span>
          <button type="button" class="ghost-link" @click="fill('TD999', 'tdcharge-admin')">管理员 TD999</button>
          <span class="foot-dot">·</span>
          <button type="button" class="ghost-link" @click="fill('TD888', 'tdcharge-admin')">财务 TD888</button>
        </div>
      </div>
    </main>

    <footer class="stage-foot">
      <span>通达集团光伏微电网智能充电管理平台 · 员工白名单与外来访客双通道</span>
    </footer>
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
.login-stage {
  position: relative;
  min-height: 100vh;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  background: linear-gradient(155deg, #f9fbfa 0%, #eff5f2 52%, #f7f8f5 100%);
  color: var(--td-ink);
}

/* 柔和呼吸光晕 */
.aurora {
  position: absolute;
  border-radius: 50%;
  filter: blur(88px);
  pointer-events: none;
}

.aurora--emerald {
  width: 620px;
  height: 620px;
  top: -180px;
  left: 50%;
  transform: translateX(-68%);
  background: radial-gradient(circle, rgba(16, 185, 129, 0.2), rgba(13, 122, 90, 0.04) 65%, transparent);
  animation: aurora-drift-a 16s ease-in-out infinite alternate;
}

.aurora--gold {
  width: 520px;
  height: 520px;
  bottom: -180px;
  right: 50%;
  transform: translateX(65%);
  background: radial-gradient(circle, rgba(245, 158, 11, 0.14), rgba(198, 124, 31, 0.03) 65%, transparent);
  animation: aurora-drift-b 20s ease-in-out infinite alternate;
}

@keyframes aurora-drift-a {
  from { transform: translate(-68%, 0) scale(1); }
  to { transform: translate(-54%, 40px) scale(1.1); }
}

@keyframes aurora-drift-b {
  from { transform: translate(65%, 0) scale(1); }
  to { transform: translate(50%, -35px) scale(1.08); }
}

/* 极简轨道动画 */
.orbital-bg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.orbit-spin-slow {
  transform-origin: 720px 450px;
  animation: spin-cw 90s linear infinite;
}

.orbit-spin-med {
  transform-origin: 720px 450px;
  animation: spin-cw 28s linear infinite;
}

.orbit-spin-rev {
  transform-origin: 720px 450px;
  animation: spin-ccw 36s linear infinite;
}

@keyframes spin-cw {
  to { transform: rotate(360deg); }
}

@keyframes spin-ccw {
  to { transform: rotate(-360deg); }
}

.stage-top {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 26px 40px;
  animation: soft-in 0.7s cubic-bezier(0.22, 1, 0.36, 1) both;
}

.stage-brand {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.16em;
  color: var(--td-ink-2);
}

.stage-brand__dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--td-green-bright);
  box-shadow: 0 0 0 4px rgba(16, 185, 129, 0.16);
}

.stage-meta {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--td-muted);
}

.meta-sep {
  opacity: 0.4;
}

.stage-center {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px 24px;
}

.sanctuary {
  width: 100%;
  max-width: 420px;
  padding: 42px 40px 32px;
  border-radius: 24px;
  background: rgba(255, 255, 255, 0.82);
  backdrop-filter: blur(24px);
  -webkit-backdrop-filter: blur(24px);
  border: 1px solid rgba(255, 255, 255, 0.92);
  box-shadow:
    0 30px 70px rgba(10, 32, 24, 0.08),
    0 2px 10px rgba(10, 32, 24, 0.03),
    inset 0 1px 0 rgba(255, 255, 255, 1);
  animation: card-rise 0.72s cubic-bezier(0.22, 1, 0.36, 1) 0.08s both;
}

@keyframes card-rise {
  from {
    opacity: 0;
    transform: translateY(20px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@keyframes soft-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

.sanctuary__head {
  text-align: center;
  margin-bottom: 30px;
}

.emblem {
  position: relative;
  width: 52px;
  height: 52px;
  margin: 0 auto 18px;
  border-radius: 16px;
  background: linear-gradient(145deg, #12b886 0%, #09664a 100%);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 12px 28px rgba(13, 122, 90, 0.28);
}

.emblem__halo {
  position: absolute;
  inset: -6px;
  border-radius: 20px;
  border: 1px solid rgba(16, 185, 129, 0.28);
  animation: emblem-breathe 3.4s ease-in-out infinite;
}

@keyframes emblem-breathe {
  0%, 100% { transform: scale(1); opacity: 0.65; }
  50% { transform: scale(1.08); opacity: 0.15; }
}

.sanctuary__title {
  font-size: 24px;
  font-weight: 800;
  letter-spacing: -0.025em;
  color: var(--td-ink);
  margin: 0 0 6px;
}

.sanctuary__sub {
  font-size: 13.5px;
  color: var(--td-muted);
  margin: 0;
  letter-spacing: 0.04em;
}

.sanctuary__form :deep(.el-form-item) {
  margin-bottom: 20px;
}

.sanctuary__form :deep(.el-form-item__label) {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--td-ink-2);
  padding-bottom: 6px;
}

.sanctuary__form :deep(.el-input__wrapper) {
  border-radius: 12px;
  padding: 4px 14px;
  background: rgba(255, 255, 255, 0.9);
  box-shadow: 0 0 0 1px rgba(15, 29, 24, 0.09) inset;
  transition: box-shadow 0.22s ease, background 0.22s ease;
}

.sanctuary__form :deep(.el-input__wrapper.is-focus) {
  background: #fff;
  box-shadow: 0 0 0 1.5px var(--td-green) inset, 0 0 0 4px rgba(13, 122, 90, 0.09);
}

.lux-btn {
  position: relative;
  overflow: hidden;
  width: 100%;
  height: 46px;
  margin-top: 6px;
  border: none;
  border-radius: 12px;
  background: linear-gradient(135deg, #0d7a5a 0%, #095c44 100%);
  color: #fff;
  font-size: 14.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  font-family: inherit;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  box-shadow: 0 10px 24px rgba(13, 122, 90, 0.24);
  transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.22s ease;
}

.lux-btn:hover:not(:disabled) {
  transform: translateY(-1.5px);
  box-shadow: 0 14px 30px rgba(13, 122, 90, 0.32);
}

.lux-btn:active:not(:disabled) {
  transform: translateY(0);
}

.lux-btn:disabled {
  opacity: 0.7;
  cursor: wait;
}

.lux-btn__sheen {
  position: absolute;
  top: 0;
  left: -75%;
  width: 50%;
  height: 100%;
  background: linear-gradient(105deg, transparent, rgba(255, 255, 255, 0.26), transparent);
  transition: left 0.65s ease;
}

.lux-btn:hover .lux-btn__sheen {
  left: 130%;
}

.sanctuary__foot {
  margin-top: 26px;
  padding-top: 18px;
  border-top: 1px solid rgba(15, 29, 24, 0.06);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--td-muted-2);
}

.foot-hint {
  color: var(--td-muted-2);
}

.foot-dot {
  opacity: 0.45;
}

.ghost-link {
  border: none;
  background: transparent;
  padding: 2px 4px;
  color: var(--td-muted);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  transition: color 0.16s ease;
}

.ghost-link:hover {
  color: var(--td-green);
}

.stage-foot {
  position: relative;
  z-index: 2;
  text-align: center;
  padding: 22px 24px;
  font-size: 12px;
  color: var(--td-muted-2);
  animation: soft-in 0.8s ease 0.25s both;
}

@media (max-width: 640px) {
  .stage-top {
    padding: 18px 20px;
  }
  .stage-meta {
    display: none;
  }
  .sanctuary {
    padding: 32px 24px 26px;
  }
}
</style>
