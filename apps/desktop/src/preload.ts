import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { ConnectionStatus, NicoDouApi } from "./shared/types";
import type { FlowSpeed, ServerEvent } from "@nico-dou/shared";

// renderer に公開するのはこの API だけ。ホストトークンは renderer に戻さない。
const api: NicoDouApi = {
  getConnectionSettings: () => ipcRenderer.invoke("nico-dou:getConnectionSettings"),
  saveConnectionSettings: (update) => ipcRenderer.invoke("nico-dou:saveConnectionSettings", update),
  deleteComment: (id) => ipcRenderer.invoke("nico-dou:deleteComment", id),
  getOverlayVisible: () => ipcRenderer.invoke("nico-dou:getOverlayVisible"),
  setOverlayVisible: (visible) => ipcRenderer.invoke("nico-dou:setOverlayVisible", visible),
  getFlowSpeed: () => ipcRenderer.invoke("nico-dou:getFlowSpeed"),
  setFlowSpeed: (speed) => ipcRenderer.invoke("nico-dou:setFlowSpeed", speed),
  onFlowSpeed: (listener) => {
    const handler = (_event: IpcRendererEvent, speed: FlowSpeed) => listener(speed);
    ipcRenderer.on("nico-dou:flowSpeed", handler);
    return () => ipcRenderer.off("nico-dou:flowSpeed", handler);
  },
  onServerEvent: (listener) => {
    const handler = (_event: IpcRendererEvent, event: ServerEvent) => listener(event);
    ipcRenderer.on("nico-dou:serverEvent", handler);
    return () => ipcRenderer.off("nico-dou:serverEvent", handler);
  },
  onConnectionStatus: (listener) => {
    const handler = (_event: IpcRendererEvent, status: ConnectionStatus) => listener(status);
    ipcRenderer.on("nico-dou:connectionStatus", handler);
    return () => ipcRenderer.off("nico-dou:connectionStatus", handler);
  },
};

contextBridge.exposeInMainWorld("nicoDou", api);
