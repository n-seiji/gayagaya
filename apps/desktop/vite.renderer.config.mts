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
    // 窓ごとに開発サーバーが立つ。依存の事前バンドルの置き場を共有すると、キャッシュが無い初回起動で
    // 互いの結果を消し合い、両方の窓が "Outdated Optimize Dep" で空になる。
    cacheDir: `node_modules/.vite/${name ?? "control_window"}`,
    // 事前バンドルに入れると、shared を変えても古い結果が使われ続け、新しい export が見つからず窓が空になる。
    optimizeDeps: { exclude: ["@gayagaya/shared"] },
    build: {
      rollupOptions: { input },
    },
  };
});
