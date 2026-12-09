import { app, BrowserWindow, ipcMain } from "electron";
import { DEFAULT_FLOW_SPEED, isFlowSpeed, type FlowSpeed } from "@nico-dou/shared";
import { deleteHostComment, HostConnection } from "./main/connection";
import {
  getConnectionConfig,
  getConnectionSettings,
  getFlowSpeed,
  saveConnectionSettings,
  setFlowSpeed,
} from "./main/secrets";
import { createControlWindow, createOverlayWindow } from "./main/windows";
import type { ConnectionSettingsUpdate } from "./shared/types";

let controlWindow: BrowserWindow | undefined;
let overlayWindow: BrowserWindow | undefined;
let overlayVisible = true;

const connection = new HostConnection({
  onEvent: (event) => {
    // リアクションはオーバーレイ窓だけに送る (一覧には出さない。設計書 4.5)。
    if (event.type === "reaction") {
      overlayWindow?.webContents.send("nico-dou:serverEvent", event);
      return;
    }
    controlWindow?.webContents.send("nico-dou:serverEvent", event);
    // オーバーレイ窓へ流すコメントは新しい投稿だけ (設計書 6.3)。
    // snapshot と user は合計の基準と節目の判定にだけ使う (設計書 8.6)。
    if (event.type === "comment" || event.type === "snapshot" || event.type === "user") {
      overlayWindow?.webContents.send("nico-dou:serverEvent", event);
    }
  },
  onStatus: (status) => controlWindow?.webContents.send("nico-dou:connectionStatus", status),
});

/** オーバーレイ窓の表示・非表示を切り替える。結果の表示状態を返す。 */
const setOverlayVisible = (visible: boolean): boolean => {
  overlayVisible = visible;
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    if (visible) overlayWindow.showInactive();
    else overlayWindow.hide();
  }
  return overlayVisible;
};

/** 保存済み設定で接続する。サーバー URL かトークンが無ければ何もしない。 */
const connectIfConfigured = async (): Promise<void> => {
  const config = await getConnectionConfig();
  if (config.serverUrl && config.hostToken) connection.start(config);
};

/** オーバーレイ窓に選ばれた速度を送る。窓が無いときは送らない。 */
const sendFlowSpeed = (speed: FlowSpeed): void => {
  if (overlayWindow && !overlayWindow.isDestroyed())
    overlayWindow.webContents.send("nico-dou:flowSpeed", speed);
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

ipcMain.handle("nico-dou:getOverlayVisible", () => overlayVisible);
ipcMain.handle("nico-dou:setOverlayVisible", (_event, visible: boolean) =>
  setOverlayVisible(Boolean(visible)),
);
ipcMain.handle("nico-dou:getConnectionSettings", () => getConnectionSettings());
ipcMain.handle("nico-dou:getFlowSpeed", () => getFlowSpeed());
// IPC は境界。選択肢以外の値が来ても既定に落としてから保存し、窓へ送る。
ipcMain.handle("nico-dou:setFlowSpeed", (_event, speed: unknown) => {
  const saved = setFlowSpeed(isFlowSpeed(speed) ? speed : DEFAULT_FLOW_SPEED);
  sendFlowSpeed(saved);
  return saved;
});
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

const openOverlayWindow = (): void => {
  overlayWindow = createOverlayWindow();
  overlayWindow.webContents.once("did-finish-load", () => sendFlowSpeed(getFlowSpeed()));
  if (overlayVisible) overlayWindow.showInactive();
};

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
  openOverlayWindow();
  void connectIfConfigured();

  app.on("activate", () => {
    if (!controlWindow || controlWindow.isDestroyed()) openControlWindow();
  });
});

app.on("window-all-closed", () => {
  connection.stop();
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => connection.stop());
