import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { ControlEvent, DisplayList, GayagayaApi, OverlayEvent } from "./shared/types";

const subscribe =
  <E>(channel: string) =>
  (listener: (event: E) => void) => {
    const handler = (_event: IpcRendererEvent, event: E) => listener(event);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.off(channel, handler);
  };

// renderer に公開するのはこの API だけ。ホストの鍵は renderer に戻さない。
const api: GayagayaApi = {
  ready: () => ipcRenderer.invoke("gayagaya:ready"),
  createRoom: (options) => ipcRenderer.invoke("gayagaya:createRoom", options),
  getServerConfig: () => ipcRenderer.invoke("gayagaya:getServerConfig"),
  endRoom: () => ipcRenderer.invoke("gayagaya:endRoom"),
  deleteComment: (id) => ipcRenderer.invoke("gayagaya:deleteComment", id),
  copyJoinUrl: () => ipcRenderer.invoke("gayagaya:copyJoinUrl"),
  exportComments: () => ipcRenderer.invoke("gayagaya:exportComments"),
  saveQuiz: (input) => ipcRenderer.invoke("gayagaya:saveQuiz", input),
  importQuizzes: (text) => ipcRenderer.invoke("gayagaya:importQuizzes", text),
  setAllQuizSeconds: (seconds) => ipcRenderer.invoke("gayagaya:setAllQuizSeconds", seconds),
  deleteQuiz: (id) => ipcRenderer.invoke("gayagaya:deleteQuiz", id),
  moveQuiz: (id, toIndex) => ipcRenderer.invoke("gayagaya:moveQuiz", id, toIndex),
  startPreparedQuiz: (id) => ipcRenderer.invoke("gayagaya:startPreparedQuiz", id),
  closeQuizNow: () => ipcRenderer.invoke("gayagaya:closeQuizNow"),
  showFinalResults: () => ipcRenderer.invoke("gayagaya:showFinalResults"),
  showSuperchatRanking: () => ipcRenderer.invoke("gayagaya:showSuperchatRanking"),
  hideQuiz: () => ipcRenderer.invoke("gayagaya:hideQuiz"),
  getOverlayVisible: () => ipcRenderer.invoke("gayagaya:getOverlayVisible"),
  setOverlayVisible: (visible) => ipcRenderer.invoke("gayagaya:setOverlayVisible", visible),
  getSoundEnabled: () => ipcRenderer.invoke("gayagaya:getSoundEnabled"),
  setSoundEnabled: (enabled) => ipcRenderer.invoke("gayagaya:setSoundEnabled", enabled),
  getDisplays: () => ipcRenderer.invoke("gayagaya:getDisplays"),
  setOverlayDisplay: (id) => ipcRenderer.invoke("gayagaya:setOverlayDisplay", id),
  onDisplaysChanged: subscribe<DisplayList>("gayagaya:displays"),
  onControlEvent: subscribe<ControlEvent>("gayagaya:control"),
  onOverlayEvent: subscribe<OverlayEvent>("gayagaya:overlay"),
};

contextBridge.exposeInMainWorld("gayagaya", api);
