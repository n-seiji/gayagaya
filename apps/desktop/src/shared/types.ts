import type { Comment, ReactionCounts, RoomAccess, ServerConfig } from "@gayagaya/shared";

/** renderer に見せてよいルームの情報。ホストの鍵は含めない。 */
export type RoomSession = Readonly<{
  roomId: string;
  joinUrl: string;
  expiresAt: number;
  access: RoomAccess;
}>;

/** ルームを作るときに操作窓から送る指定。main が検証し直す。 */
export type CreateRoomOptions = Readonly<{
  access: RoomAccess;
  allowedDomains?: readonly string[];
}>;

/** エラー状態の原因。操作窓がボタンの出し分けに使う。 */
export type RoomErrorReason = "config" | "create" | "storage" | "unauthorized";

/** ルームの状態。main が持つ状態機械の状態そのままを操作窓に見せる。 */
export type RoomState = Readonly<
  | { kind: "no-room" }
  | { kind: "creating" }
  | { kind: "connecting" | "connected" | "disconnected"; room: RoomSession }
  | { kind: "expired"; room: RoomSession }
  | { kind: "error"; reason: RoomErrorReason; message: string; room: RoomSession | null }
>;

/** main から操作窓へ送るイベント。 */
export type ControlEvent = Readonly<
  | { type: "state"; state: RoomState }
  // 記録済みのコメント全部 (読み込み時、削除の後、バックログを受け取った後)。
  | { type: "history"; comments: readonly Comment[] }
  | { type: "comment"; comment: Comment }
>;

/** main からオーバーレイ窓へ送るイベント。`comment` は今届いた新しいものだけ。 */
export type OverlayEvent = Readonly<
  // 合計金額の基準にだけ使う。流さず、祝わない。
  | { type: "history"; comments: readonly Comment[] }
  | { type: "comment"; comment: Comment }
  | { type: "reaction"; counts: ReactionCounts }
>;

/** 書き出しの結果。保存先を選ばなかったときは `cancelled`。 */
export type ExportResult = Readonly<{ status: "saved"; path: string } | { status: "cancelled" }>;

export type Unsubscribe = () => void;

/** preload が renderer に公開する API (状態と通信は main が持つ)。 */
export type GayagayaApi = Readonly<{
  /** 購読を始めたあとに呼ぶ。main が今の状態を、購読したイベントとして送り返す。 */
  ready: () => Promise<void>;
  createRoom: (options: CreateRoomOptions) => Promise<void>;
  /** Google ログインを選べるサーバーか。聞けなかったときは null。 */
  getServerConfig: () => Promise<ServerConfig | null>;
  endRoom: () => Promise<void>;
  deleteComment: (id: string) => Promise<void>;
  copyJoinUrl: () => Promise<void>;
  exportComments: () => Promise<ExportResult>;
  getOverlayVisible: () => Promise<boolean>;
  setOverlayVisible: (visible: boolean) => Promise<boolean>;
  onControlEvent: (listener: (event: ControlEvent) => void) => Unsubscribe;
  onOverlayEvent: (listener: (event: OverlayEvent) => void) => Unsubscribe;
}>;
