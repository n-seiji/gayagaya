import path from "node:path";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  shell,
  Tray,
} from "electron";
import { applyControlEvent, initialControlState } from "./control/state";
import { buildAppMenuTemplate } from "./main/appMenu";
import { buildExportPayload, exportFileName, writeExport } from "./main/exportRoom";
import { quizAdvance } from "./main/quizAdvance";
import { buildQuizMenuTemplate } from "./main/quizMenu";
import { RoomController } from "./main/roomController";
import { createQuizListStore } from "./main/quizListStore";
import { createRoomStore } from "./main/roomStore";
import { mainTextsFor, type MainTexts } from "./main/texts";
import { resolveServerUrl } from "./main/serverUrl";
import { createControlWindow, createOverlayWindow } from "./main/windows";
import { overlaySoundEnabled } from "./shared/overlaySound";
import { QUIZ_ADVANCE_ACCELERATOR } from "./shared/quizShortcut";
import { userTotals } from "./shared/userTotals";
import type { ControlEvent, ExportResult, OverlayEvent } from "./shared/types";

/** 押しっぱなしや押し間違いの連打で、発表を飛ばして次の問題へ進まないための間隔 (ミリ秒)。 */
const ADVANCE_COOLDOWN_MS = 800;

let controlWindow: BrowserWindow | undefined;
let overlayWindow: BrowserWindow | undefined;
let overlayVisible = true;
// 設定は保存せず、起動のたびに ON から始める (表示・非表示と同じ。保存先を増やさない)。
let soundEnabled = true;
let tray: Tray | undefined;
let trayTexts: MainTexts | undefined;
let trayMenuKey = "";
let lastAdvanceAt = 0;
// 操作窓と同じイベントを畳んだ写し。メニューバーと全体のショートカットが、操作窓と同じ状態から決めるために持つ。
let controlState = initialControlState;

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

const emitControl = (event: ControlEvent): void => {
  controlState = applyControlEvent(controlState, event);
  sendTo(controlWindow, "gayagaya:control", event);
  refreshTray();
};

const createController = (): RoomController => {
  const texts = mainTextsFor(preferredLanguages());
  return new RoomController({
    server: resolveServerUrl({ packaged: app.isPackaged, configured: GAYAGAYA_SERVER_URL }),
    roomsDir: path.join(app.getPath("userData"), "rooms"),
    store: createRoomStore(path.join(app.getPath("userData"), "room.json"), texts),
    quizStore: createQuizListStore(path.join(app.getPath("userData"), "quizzes.json"), texts),
    texts,
    emitControl,
    emitOverlay: (event) => sendTo(overlayWindow, "gayagaya:overlay", event),
  });
};

/** 次の 1 手 (出題・正解を出す) を、操作窓のボタンと同じ判断で行う。 */
const advanceQuiz = (): void => {
  const now = Date.now();
  if (now - lastAdvanceAt < ADVANCE_COOLDOWN_MS) return;
  const { room, quiz, quizzes, askedIds } = controlState;
  const action = quizAdvance(room, quiz, quizzes, askedIds);
  if (!action) return;
  lastAdvanceAt = now;
  if (action.kind === "close") {
    controller.closeQuizNow();
    return;
  }
  const result = controller.startPreparedQuiz(action.quiz.id);
  if (!result.ok) emitControl({ type: "quiz-notice", message: result.message });
};

const showControlWindow = (): void => {
  if (!controlWindow || controlWindow.isDestroyed()) {
    openControlWindow();
    return;
  }
  if (controlWindow.isMinimized()) controlWindow.restore();
  controlWindow.show();
  controlWindow.focus();
};

/** メニューバーのメニューを今の状態で作り直す。コメントが届くたびに呼ばれるので、中身が同じなら差し替えない。 */
function refreshTray(): void {
  if (!tray) return;
  const template = buildQuizMenuTemplate({
    texts: (trayTexts ??= mainTextsFor(preferredLanguages())),
    room: controlState.room,
    quiz: controlState.quiz,
    quizzes: controlState.quizzes,
    askedIds: controlState.askedIds,
    hasTippers: userTotals(controlState.comments).some(({ total }) => total > 0),
    shortcut: {
      accelerator: QUIZ_ADVANCE_ACCELERATOR,
      registered: controlState.shortcutRegistered === true,
    },
    advance: advanceQuiz,
    showFinalResults: () => controller.showFinalResults(),
    showSuperchatRanking: () => controller.showSuperchatRanking(),
    openControlWindow: showControlWindow,
  });
  const key = JSON.stringify(template);
  if (key === trayMenuKey) return;
  trayMenuKey = key;
  tray.setContextMenu(Menu.buildFromTemplate(template));
}

const createTray = (): Tray => {
  // 名前が Template で終わる画像は、macOS が明暗に合わせて塗る。@2x は同じ場所にあれば自動で選ばれる。
  const assets = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), "assets");
  const icon = nativeImage.createFromPath(path.join(assets, "trayTemplate.png"));
  if (icon.isEmpty()) console.error("The menu bar icon is missing:", assets);
  const created = new Tray(icon);
  created.setToolTip(mainTextsFor(preferredLanguages()).trayTooltip);
  return created;
};

const registerQuizShortcut = (): void => {
  const registered = (() => {
    try {
      return globalShortcut.register(QUIZ_ADVANCE_ACCELERATOR, advanceQuiz);
    } catch (error) {
      console.error(error);
      return false;
    }
  })();
  emitControl({ type: "quiz-shortcut", registered });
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
    sendTo(win, "gayagaya:control", {
      type: "quiz-shortcut",
      registered: controlState.shortcutRegistered === true,
    });
  } else if (win === overlayWindow) {
    // 音の状態を先に送る。あとに続く出題中の画面などで、状態が届く前に鳴らさないため。
    sendTo(win, "gayagaya:overlay", overlaySoundEvent());
    for (const initial of controller.initialOverlayEvents())
      sendTo(win, "gayagaya:overlay", initial);
  }
});
ipcMain.handle("gayagaya:getOverlayVisible", () => overlayVisible);
ipcMain.handle("gayagaya:setOverlayVisible", (_event, visible: unknown) =>
  setOverlayVisible(Boolean(visible)),
);
ipcMain.handle("gayagaya:getSoundEnabled", () => soundEnabled);
ipcMain.handle("gayagaya:setSoundEnabled", (_event, enabled: unknown) => setSoundEnabled(enabled));

const openOverlayWindow = (): void => {
  overlayWindow = createOverlayWindow();
  if (overlayVisible) overlayWindow.showInactive();
};

const openControlWindow = (): void => {
  controlWindow = createControlWindow();
};

app.whenReady().then(() => {
  controller = createController();
  for (const initial of controller.initialControlEvents()) emitControl(initial);
  tray = createTray();
  registerQuizShortcut();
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
app.on("will-quit", () => globalShortcut.unregisterAll());
