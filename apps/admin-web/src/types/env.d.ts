interface ImportMetaEnv {
  /** 后端 API 基址（默认走 Vite 代理 /api/v1） */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
