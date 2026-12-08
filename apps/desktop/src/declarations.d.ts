/// <reference types="@electron-forge/plugin-vite/forge-vite-env" />
declare module "*.css";

// 操作窓の renderer 名 (`control_window`) に対応する、Forge Vite plugin が差し込む定数。
declare const CONTROL_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
declare const CONTROL_WINDOW_VITE_NAME: string;

// オーバーレイ窓の renderer 名 (`overlay_window`) に対応する定数。
declare const OVERLAY_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
declare const OVERLAY_WINDOW_VITE_NAME: string;

interface Window {
  nicoDou: import("./shared/types").NicoDouApi;
}
