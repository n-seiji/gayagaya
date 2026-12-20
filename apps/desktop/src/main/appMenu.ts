import type { MenuItemConstructorOptions } from "electron";

export const RELEASES_URL = "https://github.com/n-seiji/gayagaya/releases/latest";

/**
 * アプリのメニュー。Electron の既定のメニューから Help (electronjs.org へのリンク) を除き、最新リリースのページを開く項目を足したもの。
 * 新しい版があるかはアプリからは確かめない (アプリの通信先を、自分のサーバーだけに保つため)。開くのはブラウザ。
 */
export const buildAppMenuTemplate = ({
  appName,
  checkForUpdatesLabel,
  openUrl,
}: Readonly<{
  appName: string;
  checkForUpdatesLabel: string;
  openUrl: (url: string) => void;
}>): MenuItemConstructorOptions[] => [
  {
    label: appName,
    submenu: [
      { role: "about" },
      { label: checkForUpdatesLabel, click: () => openUrl(RELEASES_URL) },
      { type: "separator" },
      { role: "services" },
      { type: "separator" },
      { role: "hide" },
      { role: "hideOthers" },
      { role: "unhide" },
      { type: "separator" },
      { role: "quit" },
    ],
  },
  { role: "fileMenu" },
  { role: "editMenu" },
  { role: "viewMenu" },
  { role: "windowMenu" },
];
