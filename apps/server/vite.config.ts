import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
  server: { host: "localhost", port: 5173, strictPort: true },
  plugins: [cloudflare({ viteEnvironment: { name: "worker" } })],
});
