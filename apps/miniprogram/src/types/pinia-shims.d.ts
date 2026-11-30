/**
 * Pinia 类型垫片（仅静态检查用）：保持 setup store 的返回值类型完整推导，
 * 使 store 使用侧（页面）在不安装 pinia 的 CI 环境下仍能获得真实类型。
 */
declare module 'pinia' {
  export function defineStore<T>(id: string, setup: () => T): () => T;
  export function createPinia(): unknown;
}
