import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import {
  ApiError,
  bindEmployee,
  cacheProfile,
  getToken,
  loadCachedProfile,
  setToken,
  uniBridge,
  type EmployeeProfile,
} from '../api/client';

/**
 * 登录态与员工身份（Pinia setup store）：
 * - 首次进入走 uni.login 换取 wxCode，配合工号 + 姓名完成白名单绑定
 * - 非白名单用户返回友好提示，不暴露内部错误细节
 */
export const useAuthStore = defineStore('auth', () => {
  const token = ref<string | null>(getToken());
  const profile = ref<EmployeeProfile | null>(loadCachedProfile());
  const bindingError = ref<string | null>(null);
  const binding = ref(false);

  const isBound = computed(() => token.value !== null && profile.value !== null);

  function fetchWxCode(): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      uniBridge().login({
        success: (res) => {
          if (res.code) resolve(res.code);
          else reject(new Error('微信登录失败：未获取到 code'));
        },
        fail: () => reject(new Error('微信登录失败，请退出后重试')),
      });
    });
  }

  async function bind(empNo: string, empName: string): Promise<boolean> {
    binding.value = true;
    bindingError.value = null;
    try {
      const wxCode = await fetchWxCode();
      const result = await bindEmployee({ wxCode, empNo: empNo.trim(), empName: empName.trim() });
      token.value = result.token;
      profile.value = result.profile;
      setToken(result.token);
      cacheProfile(result.profile);
      return true;
    } catch (error) {
      token.value = null;
      profile.value = null;
      setToken(null);
      cacheProfile(null);
      if (error instanceof ApiError && error.isNotWhitelisted) {
        bindingError.value = `未查询到「${empName}（${empNo}）」的充电白名单记录，请联系部门管理员在后台添加后再试。`;
      } else if (error instanceof ApiError) {
        bindingError.value = error.message;
      } else {
        bindingError.value = error instanceof Error ? error.message : '绑定失败，请稍后重试';
      }
      return false;
    } finally {
      binding.value = false;
    }
  }

  function logout(): void {
    token.value = null;
    profile.value = null;
    bindingError.value = null;
    setToken(null);
    cacheProfile(null);
  }

  return { token, profile, binding, bindingError, isBound, bind, logout };
});
