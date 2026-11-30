import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

/**
 * 方案 B PC Web 管理后台构建配置。
 * 代理 /api/v1 到后端服务，避免本地开发跨域。
 */
export default defineConfig({
  plugins: [vue()],
  server: {
    host: '127.0.0.1',
    port: 5174,
    proxy: {
      '/api/v1': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      '/api/health': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
});
