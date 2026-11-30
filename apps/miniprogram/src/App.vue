<script setup lang="ts">
// 应用根组件：仅负责全局样式与生命周期挂载（uni-app 主包入口）
</script>

<style>
page {
  --td-green: #0b6e4f;
  --td-green-dark: #08553c;
  --td-green-light: #e6f4ee;
  --td-ink: #1f2a24;
  --td-muted: #6b7c74;
  --td-line: #e2e8e4;
  --td-bg: #f5f7f6;
  --td-warn: #b25a1f;

  background-color: var(--td-bg);
  color: var(--td-ink);
  font-size: 28rpx;
  font-family: -apple-system, "PingFang SC", "Helvetica Neue", sans-serif;
}

.td-card {
  background: #ffffff;
  border-radius: 20rpx;
  padding: 32rpx;
  margin: 24rpx;
  box-shadow: 0 4rpx 16rpx rgba(11, 110, 79, 0.06);
}

.td-btn {
  height: 92rpx;
  line-height: 92rpx;
  border-radius: 16rpx;
  font-size: 32rpx;
  font-weight: 600;
  text-align: center;
  background: var(--td-green);
  color: #ffffff;
}

.td-btn--ghost {
  background: #ffffff;
  color: var(--td-green);
  border: 2rpx solid var(--td-green);
}

.td-btn--disabled {
  background: #c3d1cb;
  color: #ffffff;
}

.td-muted {
  color: var(--td-muted);
  font-size: 24rpx;
}
</style>
