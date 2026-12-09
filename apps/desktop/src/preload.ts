import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { ControlEvent, GayaApi, OverlayEvent } from "./shared/types";

const subscribe =
  <E>(channel: string) =>
  (listener: (event: E) => void) => {
    const handler = (_event: IpcRendererEvent, event: E) => listener(event);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.off(channel, handler);
  };

// renderer に公開するのはこの API だけ。ホストの鍵は renderer に戻さない。
const api: GayaApi = {
  ready: () => ipcRenderer.invoke("gaya:ready"),
  createRoom: () => ipcRenderer.invoke("gaya:createRoom"),
  endRoom: () => ipcRenderer.invoke("gaya:endRoom"),
  deleteComment: (id) => ipcRenderer.invoke("gaya:deleteComment", id),
  copyJoinUrl: () => ipcRenderer.invoke("gaya:copyJoinUrl"),
  exportComments: () => ipcRenderer.invoke("gaya:exportComments"),
  getOverlayVisible: () => ipcRenderer.invoke("gaya:getOverlayVisible"),
  setOverlayVisible: (visible) => ipcRenderer.invoke("gaya:setOverlayVisible", visible),
  onControlEvent: subscribe<ControlEvent>("gaya:control"),
  onOverlayEvent: subscribe<OverlayEvent>("gaya:overlay"),
};

contextBridge.exposeInMainWorld("gaya", api);
