import { app, BrowserWindow, ipcMain } from "electron";
import { deleteHostComment, HostConnection } from "./main/connection";
import { getConnectionConfig, getConnectionSettings, saveConnectionSettings } from "./main/secrets";
import { createControlWindow } from "./main/windows";
import type { ConnectionSettingsUpdate } from "./shared/types";

let controlWindow: BrowserWindow | undefined;

const connection = new HostConnection({
  onEvent: (event) => controlWindow?.webContents.send("nico-dou:serverEvent", event),
  onStatus: (status) => controlWindow?.webContents.send("nico-dou:connectionStatus", status),
});

/** 保存済み設定で接続する。サーバー URL かトークンが無ければ何もしない。 */
const connectIfConfigured = async (): Promise<void> => {
  const config = await getConnectionConfig();
  if (config.serverUrl && config.hostToken) connection.start(config);
};

/** renderer からの接続設定の保存を受けて、接続し直す。 */
const saveAndReconnect = async (update: ConnectionSettingsUpdate) => {
  const view = await saveConnectionSettings({
    serverUrl: String(update.serverUrl ?? ""),
    hostToken: update.hostToken === undefined ? undefined : String(update.hostToken),
  });
  await connectIfConfigured();
  return view;
};

ipcMain.handle("nico-dou:getConnectionSettings", () => getConnectionSettings());
ipcMain.handle("nico-dou:saveConnectionSettings", (_event, update: ConnectionSettingsUpdate) =>
  saveAndReconnect(update),
);
// 削除は main 経由で Bearer 付きで呼ぶ。トークンは renderer に渡さない (設計書 8.1)。
ipcMain.handle("nico-dou:deleteComment", async (_event, id: string) => {
  const config = await getConnectionConfig();
  if (!config.serverUrl || !config.hostToken) throw new Error("接続設定が保存されていません");
  const status = await deleteHostComment(config, String(id));
  if (status === 401) {
    connection.stopForAuthError();
    throw new Error("トークンが違います");
  }
  if (status < 200 || status >= 300) throw new Error(`削除に失敗しました: HTTP ${status}`);
});

const openControlWindow = (): void => {
  controlWindow = createControlWindow();
  const win = controlWindow;
  win.webContents.once("did-finish-load", () => {
    if (!win.isDestroyed())
      win.webContents.send("nico-dou:connectionStatus", connection.currentStatus());
  });
};

app.whenReady().then(() => {
  openControlWindow();
  void connectIfConfigured();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) openControlWindow();
  });
});

app.on("window-all-closed", () => {
  connection.stop();
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => connection.stop());
