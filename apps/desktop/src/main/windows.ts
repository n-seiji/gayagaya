import path from "node:path";
import { BrowserWindow } from "electron";

/** 操作窓を作る。通常の窓。オーバーレイ窓はフェーズ6で足す。 */
export const createControlWindow = (): BrowserWindow => {
  const win = new BrowserWindow({
    width: 1100,
    height: 800,
    title: "nico-dou",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (CONTROL_WINDOW_VITE_DEV_SERVER_URL) {
    void win.loadURL(CONTROL_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    void win.loadFile(path.join(__dirname, `../renderer/${CONTROL_WINDOW_VITE_NAME}/index.html`));
  }
  return win;
};
