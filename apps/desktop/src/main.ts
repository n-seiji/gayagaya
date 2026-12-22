import path from "node:path";
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, screen, shell } from "electron";
import { buildAppMenuTemplate } from "./main/appMenu";
import { buildExportPayload, exportFileName, writeExport } from "./main/exportRoom";
import { createOverlayDisplayStore, resolveOverlayDisplay } from "./main/overlayDisplay";
import { RoomController } from "./main/roomController";
import { createQuizListStore } from "./main/quizListStore";
import { createRoomStore } from "./main/roomStore";
import { mainTextsFor } from "./main/texts";
import { resolveServerUrl } from "./main/serverUrl";
import { createControlWindow, createOverlayWindow } from "./main/windows";
import { overlaySoundEnabled } from "./shared/overlaySound";
import type { DisplayInfo, DisplayList, ExportResult, OverlayEvent } from "./shared/types";

let controlWindow: BrowserWindow | undefined;
let overlayWindow: BrowserWindow | undefined;
let overlayVisible = true;
// 設定は保存せず、起動のたびに ON から始める (表示・非表示と同じ。保存先を増やさない)。
let soundEnabled = true;

const sendTo = (win: BrowserWindow | undefined, channel: string, payload: unknown): void => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
};

/** 端末の言語の並び。空のときは、アプリのロケールだけを使う。 */
const preferredLanguages = (): readonly string[] => {
  const languages = app.getPreferredSystemLanguages();
  return languages.length > 0 ? languages : [app.getLocale()];
};

// 言語を調べるのは `app` の準備ができてから (`getLocale` は準備前に呼べない)。窓と IPC は準備のあとにしか動かないので、ハンドラーが使うときには作ってある。
let controller: RoomController;

const createController = (): RoomController => {
  const texts = mainTextsFor(preferredLanguages());
  return new RoomController({
    server: resolveServerUrl({ packaged: app.isPackaged, configured: GAYAGAYA_SERVER_URL }),
    roomsDir: path.join(app.getPath("userData"), "rooms"),
    store: createRoomStore(path.join(app.getPath("userData"), "room.json"), texts),
    quizStore: createQuizListStore(path.join(app.getPath("userData"), "quizzes.json"), texts),
    texts,
    emitControl: (event) => sendTo(controlWindow, "gayagaya:control", event),
    emitOverlay: (event) => sendTo(overlayWindow, "gayagaya:overlay", event),
  });
};

const overlaySoundEvent = (): OverlayEvent => ({
  type: "sound",
  enabled: overlaySoundEnabled(soundEnabled, overlayVisible),
});

/** オーバーレイ窓の表示・非表示を切り替える。結果の表示状態を返す。 */
const setOverlayVisible = (visible: boolean): boolean => {
  overlayVisible = visible;
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    if (visible) overlayWindow.showInactive();
    else overlayWindow.hide();
    sendTo(overlayWindow, "gayagaya:overlay", overlaySoundEvent());
  }
  return overlayVisible;
};

/** 効果音の ON / OFF を切り替える。結果の設定を返す。窓の外から来た値なので、真偽値だけを受け付ける。 */
const setSoundEnabled = (enabled: unknown): boolean => {
  if (typeof enabled !== "boolean") throw new Error("Sound must be switched with true or false.");
  soundEnabled = enabled;
  sendTo(overlayWindow, "gayagaya:overlay", overlaySoundEvent());
  return soundEnabled;
};

let overlayDisplayStore: ReturnType<typeof createOverlayDisplayStore>;
// 選んだ id。つながっていなくても持ち続け、戻ってきたらそちらへ戻る。
let chosenDisplayId: number | undefined;

const connectedDisplays = (): readonly DisplayInfo[] => {
  const primaryId = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map(({ id, label, bounds }) => ({
    id,
    name: label,
    bounds,
    primary: id === primaryId,
  }));
};

const displayEvent = (display: DisplayInfo): OverlayEvent => ({
  type: "display",
  top: display.bounds.y,
});

/** オーバーレイ窓を、選んだ (外れていればプライマリの) ディスプレイに合わせ、操作窓へ一覧を送る。 */
const syncDisplays = (): DisplayList => {
  const displays = connectedDisplays();
  const target = resolveOverlayDisplay(displays, chosenDisplayId);
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.setBounds(target.bounds);
    sendTo(overlayWindow, "gayagaya:overlay", displayEvent(target));
  }
  const list = { displays, selectedId: target.id };
  sendTo(controlWindow, "gayagaya:displays", list);
  return list;
};

const chooseOverlayDisplay = async (id: unknown): Promise<DisplayList> => {
  if (!Number.isInteger(id)) throw new Error("A display must be chosen by its id.");
  await overlayDisplayStore.save(id as number);
  chosenDisplayId = id as number;
  return syncDisplays();
};

/** 保存先を選ばせて、ルームのコメントを JSON で書き出す。 */
const exportComments = async (): Promise<ExportResult> => {
  const source = controller.exportSource();
  if (!source) throw new Error("There is no room to export.");
  const now = new Date();
  const options = {
    defaultPath: path.join(app.getPath("documents"), exportFileName(source.room.roomId, now)),
    filters: [{ name: "JSON", extensions: ["json"] }],
  };
  const picked = controlWindow
    ? await dialog.showSaveDialog(controlWindow, options)
    : await dialog.showSaveDialog(options);
  if (picked.canceled || !picked.filePath) return { status: "cancelled" };
  await writeExport(picked.filePath, buildExportPayload(source.room, source.comments, now));
  return { status: "saved", path: picked.filePath };
};

ipcMain.handle("gayagaya:createRoom", (_event, options: unknown) => controller.createRoom(options));
ipcMain.handle("gayagaya:getServerConfig", () => controller.serverConfig());
ipcMain.handle("gayagaya:endRoom", () => controller.endRoom());
ipcMain.handle("gayagaya:deleteComment", (_event, id: unknown) =>
  controller.deleteComment(String(id)),
);
ipcMain.handle("gayagaya:copyJoinUrl", () => {
  const url = controller.joinUrl();
  if (url) clipboard.writeText(url);
});
ipcMain.handle("gayagaya:saveQuiz", (_event, input: unknown) => controller.saveQuiz(input));
ipcMain.handle("gayagaya:importQuizzes", (_event, text: unknown) => controller.importQuizzes(text));
ipcMain.handle("gayagaya:setAllQuizSeconds", (_event, seconds: unknown) =>
  controller.setAllQuizSeconds(seconds),
);
ipcMain.handle("gayagaya:deleteQuiz", (_event, id: unknown) => controller.deleteQuiz(String(id)));
ipcMain.handle("gayagaya:moveQuiz", (_event, id: unknown, toIndex: unknown) =>
  controller.moveQuiz(String(id), toIndex),
);
ipcMain.handle("gayagaya:startPreparedQuiz", (_event, id: unknown) =>
  controller.startPreparedQuiz(String(id)),
);
ipcMain.handle("gayagaya:closeQuizNow", () => controller.closeQuizNow());
ipcMain.handle("gayagaya:showFinalResults", () => controller.showFinalResults());
ipcMain.handle("gayagaya:showSuperchatRanking", () => controller.showSuperchatRanking());
ipcMain.handle("gayagaya:hideQuiz", () => controller.hideQuiz());
ipcMain.handle("gayagaya:exportComments", exportComments);
// 窓の読み込み完了を待つ push は renderer の購読開始より早いことがあるので、
// renderer が購読してから「今の状態をください」と頼む形にする。
ipcMain.handle("gayagaya:ready", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win === controlWindow) {
    for (const initial of controller.initialControlEvents())
      sendTo(win, "gayagaya:control", initial);
  } else if (win === overlayWindow) {
    // 音の状態を先に送る。あとに続く出題中の画面などで、状態が届く前に鳴らさないため。
    sendTo(win, "gayagaya:overlay", overlaySoundEvent());
    sendTo(
      win,
      "gayagaya:overlay",
      displayEvent(resolveOverlayDisplay(connectedDisplays(), chosenDisplayId)),
    );
    for (const initial of controller.initialOverlayEvents())
      sendTo(win, "gayagaya:overlay", initial);
  }
});
ipcMain.handle("gayagaya:getOverlayVisible", () => overlayVisible);
ipcMain.handle("gayagaya:setOverlayVisible", (_event, visible: unknown) =>
  setOverlayVisible(Boolean(visible)),
);
ipcMain.handle("gayagaya:getDisplays", () => {
  const displays = connectedDisplays();
  return { displays, selectedId: resolveOverlayDisplay(displays, chosenDisplayId).id };
});
ipcMain.handle("gayagaya:setOverlayDisplay", (_event, id: unknown) => chooseOverlayDisplay(id));
ipcMain.handle("gayagaya:getSoundEnabled", () => soundEnabled);
ipcMain.handle("gayagaya:setSoundEnabled", (_event, enabled: unknown) => setSoundEnabled(enabled));

const openOverlayWindow = (): void => {
  overlayWindow = createOverlayWindow(
    resolveOverlayDisplay(connectedDisplays(), chosenDisplayId).bounds,
  );
  if (overlayVisible) overlayWindow.showInactive();
};

const openControlWindow = (): void => {
  controlWindow = createControlWindow();
};

app.whenReady().then(async () => {
  controller = createController();
  overlayDisplayStore = createOverlayDisplayStore(
    path.join(app.getPath("userData"), "overlay.json"),
  );
  chosenDisplayId = await overlayDisplayStore.load();
  screen.on("display-added", syncDisplays);
  screen.on("display-removed", syncDisplays);
  screen.on("display-metrics-changed", syncDisplays);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      buildAppMenuTemplate({
        appName: app.name,
        checkForUpdatesLabel: mainTextsFor(preferredLanguages()).checkForUpdates,
        openUrl: (url) => void shell.openExternal(url).catch(console.error),
      }),
    ),
  );
  openControlWindow();
  openOverlayWindow();
  void controller.start();

  app.on("activate", () => {
    if (!controlWindow || controlWindow.isDestroyed()) openControlWindow();
    if (!overlayWindow || overlayWindow.isDestroyed()) openOverlayWindow();
  });
});

// mac では窓を閉じてもアプリは残り、コメントの受け取りと保存を続ける (止めるのは終了のとき)。
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => controller.stop());
