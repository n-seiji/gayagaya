import fs from "node:fs";
import path from "node:path";
import { app, safeStorage } from "electron";
import { DEFAULT_FLOW_SPEED, isFlowSpeed, type FlowSpeed } from "@nico-dou/shared";
import type { ConnectionSettingsUpdate, ConnectionSettingsView } from "../shared/types";
import type { ConnectionConfig } from "./connection";

/**
 * 接続設定の保存 (twin の `src/main/secrets.ts` と同じ形)。
 * ホストトークンは safeStorage で暗号化して保存し、renderer には渡さない。
 * サーバー URL は秘密ではないので平文で持つ (twin の設定ファイルと同じ扱い)。
 * 暗号化が使えない環境では保存を拒否する (平文では書かない)。
 */
interface StoredSettings {
  serverUrl?: string;
  hostToken?: string; // base64 (暗号化済み)
  flowSpeed?: FlowSpeed;
}

function settingsPath(): string {
  return path.join(app.getPath("userData"), "host.json");
}

function read(): StoredSettings {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsPath(), "utf8")) as Partial<StoredSettings>;
    return {
      serverUrl: typeof parsed.serverUrl === "string" ? parsed.serverUrl : undefined,
      hostToken: typeof parsed.hostToken === "string" ? parsed.hostToken : undefined,
      flowSpeed: isFlowSpeed(parsed.flowSpeed) ? parsed.flowSpeed : undefined,
    };
  } catch {
    return {};
  }
}

function write(settings: StoredSettings): void {
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), { mode: 0o600 });
}

async function encrypt(value: string): Promise<string> {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new Error("この環境では OS の暗号化が使えないため、トークンを保存できません");
  }
  return (await safeStorage.encryptStringAsync(value)).toString("base64");
}

async function decrypt(value: string | undefined): Promise<string> {
  if (!value || !(await safeStorage.isAsyncEncryptionAvailable())) return "";
  try {
    return (await safeStorage.decryptStringAsync(Buffer.from(value, "base64"))).result;
  } catch {
    return "";
  }
}

const viewOf = async (settings: StoredSettings): Promise<ConnectionSettingsView> => ({
  serverUrl: settings.serverUrl ?? "",
  hasHostToken: Boolean(settings.hostToken),
  encryptionAvailable: await safeStorage.isAsyncEncryptionAvailable(),
});

/** renderer に見せる接続設定 (トークン本体は含まない)。 */
export const getConnectionSettings = async (): Promise<ConnectionSettingsView> => viewOf(read());

/** 接続設定を保存する。`hostToken` を省くときは保存済みのトークンをそのまま使う。 */
export const saveConnectionSettings = async (
  update: ConnectionSettingsUpdate,
): Promise<ConnectionSettingsView> => {
  const settings = read();
  settings.serverUrl = update.serverUrl.trim();
  if (update.hostToken !== undefined) {
    const token = update.hostToken.trim();
    settings.hostToken = token ? await encrypt(token) : undefined;
  }
  write(settings);
  return viewOf(settings);
};

/** 保存済みのコメント速度。壊れた値が入っていても既定の normal を返す。 */
export const getFlowSpeed = (): FlowSpeed => read().flowSpeed ?? DEFAULT_FLOW_SPEED;

/** コメント速度を保存する。トークンとサーバー URL はそのまま残す。 */
export const setFlowSpeed = (speed: FlowSpeed): FlowSpeed => {
  const settings = read();
  settings.flowSpeed = speed;
  write(settings);
  return speed;
};

/** main の内部でだけ使う接続設定 (復号したトークンを含む)。renderer には渡さない。 */
export const getConnectionConfig = async (): Promise<ConnectionConfig> => {
  const settings = read();
  return {
    serverUrl: settings.serverUrl ?? "",
    hostToken: await decrypt(settings.hostToken),
  };
};
