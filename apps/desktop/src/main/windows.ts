import path from "node:path";
import { BrowserWindow, screen } from "electron";

const webPreferences = {
  preload: path.join(__dirname, "preload.cjs"),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
} as const;

/** 操作窓を作る。通常の窓。 */
export const createControlWindow = (): BrowserWindow => {
  const win = new BrowserWindow({
    width: 1100,
    height: 800,
    title: "gayagaya",
    webPreferences,
  });

  if (CONTROL_WINDOW_VITE_DEV_SERVER_URL) {
    void win.loadURL(`${CONTROL_WINDOW_VITE_DEV_SERVER_URL}/src/control/index.html`);
  } else {
    void win.loadFile(
      path.join(__dirname, `../renderer/${CONTROL_WINDOW_VITE_NAME}/src/control/index.html`),
    );
  }
  return win;
};

/**
 * オーバーレイ窓を作る。プライマリディスプレイ全体を覆う透明な窓で、
 * クリックを通し、フォーカスを奪わない (設計書 8.2)。
 * 表示は呼び出し側が `showInactive()` で行う。
 */
export const createOverlayWindow = (): BrowserWindow => {
  const { x, y, width, height } = screen.getPrimaryDisplay().bounds;
  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    frame: false,
    hasShadow: false,
    focusable: false,
    resizable: false,
    show: false,
    webPreferences: {
      ...webPreferences,
      // 窓はクリックを通すので触られない。効果音の AudioContext を、操作なしで始められるようにする。
      // Electron 45 の既定値と同じだが、音が鳴る前提の設定なので、既定値が変わっても動くよう明示する。
      autoplayPolicy: "no-user-gesture-required",
    },
  });

  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  if (OVERLAY_WINDOW_VITE_DEV_SERVER_URL) {
    void win.loadURL(`${OVERLAY_WINDOW_VITE_DEV_SERVER_URL}/src/overlay/index.html`);
  } else {
    void win.loadFile(
      path.join(__dirname, `../renderer/${OVERLAY_WINDOW_VITE_NAME}/src/overlay/index.html`),
    );
  }
  return win;
};
