/**
 * 离线类型垫片（仅静态检查用）。
 *
 * 小程序运行时依赖（vue / pinia / uni 宿主 API）在 CI 中不安装，
 * 这里只声明本工程实际用到的极小 API 面，保证 `tsc --noEmit` 可离线全量通过。
 * 使用 `uni` 宿主能力统一经 `src/api/client.ts` 的 uniBridge 访问，避免与 @dcloudio/types 的全局声明冲突。
 */

declare module 'vue' {
  export interface Ref<T> {
    value: T;
  }

  export function ref<T>(value: T): Ref<T>;
  export function ref<T = undefined>(): Ref<T | undefined>;
  export function computed<T>(getter: () => T): { readonly value: T };
  export function reactive<T extends object>(target: T): T;
  export function createSSRApp(component: unknown): { use(plugin: unknown): unknown; mount(root: unknown): void };
}

/** 单文件组件入口（真实构建时由 @dcloudio/vite-plugin-uni 处理） */
declare module '*.vue' {
  const component: unknown;
  export default component;
}
