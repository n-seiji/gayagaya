/// <reference types="@electron-forge/plugin-vite/forge-vite-env" />
declare module "*.css";
// 録音は Vite の `?inline` で data URL (文字列) として取り込む (overlay/sound/samples.ts)。
declare module "*.wav?inline" {
  const dataUrl: string;
  export default dataUrl;
}

// 操作窓の renderer 名 (`control_window`) に対応する、Forge Vite plugin が差し込む定数。
declare const CONTROL_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
declare const CONTROL_WINDOW_VITE_NAME: string;

// オーバーレイ窓の renderer 名 (`overlay_window`) に対応する定数。
declare const OVERLAY_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
declare const OVERLAY_WINDOW_VITE_NAME: string;

// ビルド時に vite.main.config.mts が埋め込む接続先 (main プロセスだけで使う)。
declare const GAYAGAYA_SERVER_URL: string;

interface Window {
  gayagaya: import("./shared/types").GayagayaApi;
}
