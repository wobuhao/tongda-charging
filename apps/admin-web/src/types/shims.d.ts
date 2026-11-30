/**
 * 离线类型垫片（仅静态检查用）。
 *
 * 前端运行时依赖（vue / vue-router / pinia / element-plus）在 CI 中不安装，
 * 这里只声明本工程实际用到的极小 API 面，保证 `tsc --noEmit` 可离线全量通过。
 * 真实构建由 Vite + @vitejs/plugin-vue 处理。
 */

declare module 'vue' {
  export type Component = unknown;

  export interface Ref<T> {
    value: T;
  }

  export interface App {
    use(plugin: unknown): App;
    mount(root: string | Element): void;
  }

  export function createApp(component: unknown): App;
  export function ref<T>(value: T): Ref<T>;
  export function ref<T = undefined>(): Ref<T | undefined>;
  export function computed<T>(getter: () => T): { readonly value: T };
  export function reactive<T extends object>(target: T): T;
  export function onMounted(fn: () => void): void;
  export function onUnmounted(fn: () => void): void;
  export function watch<T>(source: unknown, cb: (value: T) => void): void;
}

declare module 'vue-router' {
  export interface RouteLocationNormalized {
    path: string;
    fullPath: string;
    meta: Record<string, unknown>;
    query: Record<string, string>;
  }

  export interface RouteRecordRaw {
    path: string;
    name?: string;
    component?: unknown;
    redirect?: string;
    meta?: Record<string, unknown>;
    children?: RouteRecordRaw[];
  }

  export interface Router {
    beforeEach(
      guard: (
        to: RouteLocationNormalized,
        from: RouteLocationNormalized,
        next: (target?: string | boolean) => void
      ) => void
    ): void;
    push(target: string): void;
    readonly currentRoute: { readonly value: RouteLocationNormalized };
  }

  export function createRouter(options: { history: unknown; routes: RouteRecordRaw[] }): Router;
  export function createWebHistory(base?: string): unknown;
  export function useRouter(): Router;
  export function useRoute(): RouteLocationNormalized;
}

declare module 'pinia' {
  export function createPinia(): unknown;
  export function defineStore<T>(id: string, setup: () => T): () => T;
}

declare module 'element-plus' {
  const plugin: unknown;
  export default plugin;

  export interface MessageHandler {
    (options: { message: string; type?: 'success' | 'warning' | 'info' | 'error' }): void;
    success(message: string): void;
    warning(message: string): void;
    info(message: string): void;
    error(message: string): void;
  }

  export const ElMessage: MessageHandler;

  export const ElMessageBox: {
    confirm(message: string, title?: string, options?: Record<string, unknown>): Promise<void>;
    alert(message: string, title?: string, options?: Record<string, unknown>): Promise<void>;
  };
}

/** 单文件组件入口（真实构建时由 @vitejs/plugin-vue 处理） */
declare module '*.vue' {
  const component: unknown;
  export default component;
}

declare module '*.css';
