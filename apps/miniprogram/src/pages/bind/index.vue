<template>
  <view class="bind">
    <view class="bind__hero">
      <view class="bind__logo">TD</view>
      <view class="bind__title">通达光伏充电</view>
      <view class="bind__subtitle">园区光伏绿电 · 员工专属充电</view>
    </view>

    <view class="td-card">
      <view class="field">
        <view class="field__label">员工工号</view>
        <input v-model="empNo" class="field__input" placeholder="请输入工号，如 E1024" :maxlength="32" />
      </view>
      <view class="field">
        <view class="field__label">员工姓名</view>
        <input v-model="empName" class="field__input" placeholder="请输入与工号一致的姓名" :maxlength="32" />
      </view>

      <view v-if="auth.bindingError" class="alert">{{ auth.bindingError }}</view>

      <view
        class="td-btn"
        :class="{ 'td-btn--disabled': auth.binding }"
        @tap="submit"
      >
        {{ auth.binding ? '正在验证白名单…' : '绑定并开始充电' }}
      </view>

      <view class="hint td-muted">
        仅限已录入白名单的在职员工使用；如需开通请联系所在部门管理员。
      </view>
    </view>

    <view class="bind__footer td-muted">充电电费按光伏分时电价结算，未消耗预付金将原路退回。</view>
  </view>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import { useAuthStore } from '../../stores/auth';
import { uniBridge } from '../../api/client';

const auth = useAuthStore();
const empNo = ref('');
const empName = ref('');

onLoad(() => {
  if (auth.isBound) {
    uniBridge().redirectTo({ url: '/pages/charger/index' });
  }
});

async function submit(): Promise<void> {
  if (auth.binding) return;
  if (empNo.value.trim() === '' || empName.value.trim() === '') {
    uniBridge().showToast({ title: '请填写工号与姓名', icon: 'none' });
    return;
  }
  const ok = await auth.bind(empNo.value, empName.value);
  if (!ok) return;
  uniBridge().showToast({ title: '绑定成功', icon: 'success' });
  setTimeout(() => uniBridge().redirectTo({ url: '/pages/charger/index' }), 600);
}
</script>

<style scoped>
.bind {
  min-height: 100vh;
  padding-bottom: 60rpx;
}

.bind__hero {
  padding: 96rpx 48rpx 56rpx;
  background: linear-gradient(160deg, #0b6e4f 0%, #08553c 100%);
  border-bottom-left-radius: 40rpx;
  border-bottom-right-radius: 40rpx;
}

.bind__logo {
  width: 96rpx;
  height: 96rpx;
  line-height: 96rpx;
  text-align: center;
  border-radius: 24rpx;
  background: rgba(255, 255, 255, 0.16);
  color: #ffffff;
  font-size: 40rpx;
  font-weight: 700;
  letter-spacing: 2rpx;
}

.bind__title {
  margin-top: 28rpx;
  color: #ffffff;
  font-size: 44rpx;
  font-weight: 700;
}

.bind__subtitle {
  margin-top: 12rpx;
  color: rgba(255, 255, 255, 0.78);
  font-size: 26rpx;
}

.field {
  margin-bottom: 32rpx;
}

.field__label {
  font-size: 26rpx;
  color: var(--td-muted);
  margin-bottom: 12rpx;
}

.field__input {
  height: 88rpx;
  padding: 0 24rpx;
  border-radius: 14rpx;
  background: var(--td-bg);
  border: 2rpx solid var(--td-line);
  font-size: 30rpx;
}

.alert {
  margin-bottom: 24rpx;
  padding: 22rpx 24rpx;
  border-radius: 14rpx;
  background: #fdf3ea;
  color: var(--td-warn);
  font-size: 26rpx;
  line-height: 1.6;
}

.hint {
  margin-top: 24rpx;
  line-height: 1.6;
}

.bind__footer {
  margin: 24rpx 48rpx 0;
  line-height: 1.6;
}
</style>
