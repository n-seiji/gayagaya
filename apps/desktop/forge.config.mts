import type { ForgeConfig } from "@electron-forge/shared-types";
import { MakerZIP } from "@electron-forge/maker-zip";
import { VitePlugin } from "@electron-forge/plugin-vite";
import { FusesPlugin } from "@electron-forge/plugin-fuses";
import { FuseV1Options, FuseVersion } from "@electron/fuses";

// 署名と公証は環境変数があるときだけ行う。無ければ署名なしでビルドできる (ローカルの make)。
// リリースは .github/workflows/release.yml が全部を渡し、署名と公証の結果をそこで検証する。
const { CODESIGN_IDENTITY, ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8 } = process.env;
const notarizeSettings = [ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8];
const notarize = notarizeSettings.every(Boolean);
if (!notarize && notarizeSettings.some(Boolean)) {
  throw new Error("Notarization needs ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_P8 together.");
}
if (notarize && !CODESIGN_IDENTITY) {
  throw new Error("Notarization needs CODESIGN_IDENTITY: only a signed app can be notarized.");
}

const config: ForgeConfig = {
  packagerConfig: {
    asar: true,
    // 拡張子なしで渡す (Forge が OS ごとに .icns / .ico を選ぶ)。
    icon: "./assets/icon",
    // Hardened Runtime と Electron に要る entitlements は osx-sign の既定に任せる。
    // continueOnError は既定が true で、署名に失敗しても署名なしのアプリを出してしまうので false にする。
    // 署名は fuses を書き換えた後に走る (FusesPlugin は packageAfterCopy、署名はその後)。
    ...(CODESIGN_IDENTITY && {
      osxSign: { identity: CODESIGN_IDENTITY, continueOnError: false },
    }),
    // notarize が成功すると、アプリへの staple まで済む (zip にはその後のアプリが入る)。
    ...(notarize && {
      osxNotarize: {
        appleApiKey: ASC_KEY_P8!,
        appleApiKeyId: ASC_KEY_ID!,
        appleApiIssuer: ASC_ISSUER_ID!,
      },
    }),
  },
  rebuildConfig: {},
  // Mac アプリとして配布する。arm64 と x64 を別々の zip にする (--arch で選ぶ)
  makers: [new MakerZIP({}, ["darwin"])],
  plugins: [
    new VitePlugin({
      build: [
        {
          entry: "src/main.ts",
          config: "vite.main.config.mts",
          target: "main",
        },
        {
          entry: "src/preload.ts",
          config: "vite.preload.config.mts",
          target: "preload",
        },
      ],
      renderer: [
        {
          name: "control_window",
          config: "vite.renderer.config.mts",
        },
        {
          name: "overlay_window",
          config: "vite.renderer.config.mts",
        },
      ],
    }),
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
