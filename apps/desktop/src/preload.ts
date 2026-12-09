import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { ConnectionStatus, GayaApi } from "./shared/types";
import type { ServerEvent } from "@gaya/shared";

// renderer に公開するのはこの API だけ。ホストトークンは renderer に戻さない。
const api: GayaApi = {
  getConnectionSettings: () => ipcRenderer.invoke("gaya:getConnectionSettings"),
  saveConnectionSettings: (update) => ipcRenderer.invoke("gaya:saveConnectionSettings", update),
  deleteComment: (id) => ipcRenderer.invoke("gaya:deleteComment", id),
  getOverlayVisible: () => ipcRenderer.invoke("gaya:getOverlayVisible"),
  setOverlayVisible: (visible) => ipcRenderer.invoke("gaya:setOverlayVisible", visible),
  onServerEvent: (listener) => {
    const handler = (_event: IpcRendererEvent, event: ServerEvent) => listener(event);
    ipcRenderer.on("gaya:serverEvent", handler);
    return () => ipcRenderer.off("gaya:serverEvent", handler);
  },
  onConnectionStatus: (listener) => {
    const handler = (_event: IpcRendererEvent, status: ConnectionStatus) => listener(status);
    ipcRenderer.on("gaya:connectionStatus", handler);
    return () => ipcRenderer.off("gaya:connectionStatus", handler);
  },
};

contextBridge.exposeInMainWorld("gaya", api);
