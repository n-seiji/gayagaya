import { defineConfig } from "vite";

// https://vitejs.dev/config
export default defineConfig({
  define: {
    // 接続先はビルド時に決める。未指定なら空文字で、起動時に main/serverUrl.ts が扱いを決める。
    GAYAGAYA_SERVER_URL: JSON.stringify(process.env.GAYAGAYA_SERVER_URL ?? ""),
  },
});
