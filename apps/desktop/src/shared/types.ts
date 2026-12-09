import type { FlowSpeed, ServerEvent } from "@nico-dou/shared";

/** サーバーへの接続状態。操作窓にこのまま表示する。 */
export type ConnectionStatus = "connecting" | "connected" | "disconnected" | "auth-error";

/** renderer に見せる接続設定。トークン本体は返さず「保存済みか」だけを返す。 */
export type ConnectionSettingsView = Readonly<{
  serverUrl: string;
  hasHostToken: boolean;
  encryptionAvailable: boolean;
}>;

/** renderer から保存する接続設定。`hostToken` を省くときは保存済みのトークンをそのまま使う。 */
export type ConnectionSettingsUpdate = Readonly<{
  serverUrl: string;
  hostToken?: string;
}>;

export type Unsubscribe = () => void;

/** preload が renderer に公開する API (メイン側がトークンと通信を持つ)。 */
export type NicoDouApi = Readonly<{
  getConnectionSettings: () => Promise<ConnectionSettingsView>;
  saveConnectionSettings: (update: ConnectionSettingsUpdate) => Promise<ConnectionSettingsView>;
  deleteComment: (id: string) => Promise<void>;
  getOverlayVisible: () => Promise<boolean>;
  setOverlayVisible: (visible: boolean) => Promise<boolean>;
  getFlowSpeed: () => Promise<FlowSpeed>;
  setFlowSpeed: (speed: FlowSpeed) => Promise<FlowSpeed>;
  onFlowSpeed: (listener: (speed: FlowSpeed) => void) => Unsubscribe;
  onServerEvent: (listener: (event: ServerEvent) => void) => Unsubscribe;
  onConnectionStatus: (listener: (status: ConnectionStatus) => void) => Unsubscribe;
}>;
