/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_LIVE2D_MODEL?: string;
  readonly VITE_TOY_BUILD?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
