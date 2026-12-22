import { execFile } from "node:child_process";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { ForgeConfig, ForgePlatform } from "@electron-forge/shared-types";
import { MakerBase, type MakerOptions } from "@electron-forge/maker-base";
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

// アプリと /Applications へのリンクを並べた dmg を、macOS の hdiutil で作る。
// @electron-forge/maker-dmg (appdmg) は使わない: ネイティブのビルドが要る依存 (fs-xattr, macos-alias) が入り、
// 署名の鍵を持つ release のジョブでインストールスクリプトを走らせることになる。背景画像やアイコン配置は要らない。
// dmg 自体の署名・公証・staple は release.yml が行う (Forge が署名・公証するのはアプリだけ)。
class MakerDMG extends MakerBase<Record<string, never>> {
  name = "dmg";
  defaultPlatforms: ForgePlatform[] = ["darwin"];
  override requiredExternalBinaries = ["hdiutil", "ditto"];

  override isSupportedOnCurrentPlatform() {
    return process.platform === "darwin";
  }

  override async make({ dir, makeDir, appName, packageJSON, targetArch }: MakerOptions) {
    const dmgPath = path.resolve(
      makeDir,
      "dmg",
      targetArch,
      `${path.basename(dir)}-${packageJSON.version}.dmg`,
    );
    await this.ensureFile(dmgPath);
    const stage = await mkdtemp(path.join(tmpdir(), "gayagaya-dmg-"));
    try {
      const run = promisify(execFile);
      await run("ditto", [path.join(dir, `${appName}.app`), path.join(stage, `${appName}.app`)]);
      await symlink("/Applications", path.join(stage, "Applications"));
      await run("hdiutil", [
        "create",
        "-volname",
        appName,
        "-srcfolder",
        stage,
        // LZMA 圧縮 (macOS 10.15 以降で開ける)。arm64 で UDZO 132 MB、ULFO 118 MB、ULMO 91 MB だった
        "-format",
        "ULMO",
        "-ov",
        dmgPath,
      ]);
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
    return [dmgPath];
  }
}

const config: ForgeConfig = {
  packagerConfig: {
    asar: true,
    // 拡張子なしで渡す (Forge が OS ごとに .icns / .ico を選ぶ)。
    icon: "./assets/icon",
    // メニューバーのアイコン。asar の外 (Contents/Resources) に置き、main が process.resourcesPath から読む。
    extraResource: ["./assets/trayTemplate.png", "./assets/trayTemplate@2x.png"],
    // Hardened Runtime と Electron に要る entitlements は osx-sign の既定に任せる。
    // continueOnError は既定が true で、署名に失敗しても署名なしのアプリを出してしまうので false にする。
    // 署名は fuses を書き換えた後に走る (FusesPlugin は packageAfterCopy、署名はその後)。
    ...(CODESIGN_IDENTITY && {
      osxSign: { identity: CODESIGN_IDENTITY, continueOnError: false },
    }),
    // notarize が成功すると、アプリへの staple まで済む (dmg にはその後のアプリが入る)。
    ...(notarize && {
      osxNotarize: {
        appleApiKey: ASC_KEY_P8!,
        appleApiKeyId: ASC_KEY_ID!,
        appleApiIssuer: ASC_ISSUER_ID!,
      },
    }),
  },
  rebuildConfig: {},
  // Mac アプリとして配布する。arm64 と x64 を別々の dmg にする (--arch で選ぶ)
  makers: [new MakerDMG({}, ["darwin"])],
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
