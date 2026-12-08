import { defineConfig } from "vite";

// https://vitejs.dev/config
// renderer が 2 つ (操作窓とオーバーレイ窓) あるため、Forge Vite plugin が渡す
// `forgeConfigSelf.name` でビルド対象の HTML を切り替える。
type ForgeConfigEnv = Readonly<{
  forgeConfigSelf?: Readonly<{ name?: string }>;
}>;

export default defineConfig((env) => {
  const name = (env as ForgeConfigEnv).forgeConfigSelf?.name;
  const input = name === "overlay_window" ? "src/overlay/index.html" : "src/control/index.html";
  return {
    build: {
      rollupOptions: { input },
    },
  };
});
