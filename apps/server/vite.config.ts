import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig(({ command }) => ({
  server: { host: "localhost", port: 5180, strictPort: true },
  plugins: [
    cloudflare({
      viteEnvironment: { name: "worker" },
      // secrets.required がある Worker では、開発サーバーは secrets.required か vars に宣言された名前しか .dev.vars から読まない。
      // 任意の Google の資格情報をローカルで読ませるため、開発サーバーのときだけ空の vars として宣言する。
      // build に入れると、生成される設定をそのままデプロイするので、本番の secret を空で置き換えてしまう。
      config:
        command === "serve"
          ? { vars: { GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" } }
          : undefined,
    }),
  ],
}));
