import type { RoomSession, RoomState } from "../shared/types";

export const initialRoomState: RoomState = { kind: "no-room" };

const UNAUTHORIZED_MESSAGE = "このルームのホスト用の鍵が合いません";

export type RoomEvent = Readonly<
  | { type: "config-invalid"; message: string }
  | { type: "restore"; room: RoomSession; now: number }
  | { type: "create-requested" }
  | { type: "created"; room: RoomSession }
  | { type: "create-failed"; message: string }
  | { type: "socket-connecting" }
  | { type: "socket-open" }
  | { type: "socket-closed" }
  | { type: "unauthorized" }
  | { type: "gone" }
  | { type: "storage-failed"; message: string }
  | { type: "tick"; now: number }
  | { type: "end" }
>;

/** 状態が持つルーム。ルームが無い状態では null。 */
export const roomOf = (state: RoomState): RoomSession | null =>
  "room" in state ? state.room : null;

const isExpired = (room: RoomSession, now: number): boolean => now >= room.expiresAt;

/** 接続の切れ目の通知を受けられるのは、つないでいる最中の 3 状態だけ。 */
const isLive = (
  state: RoomState,
): state is Extract<
  RoomState,
  { room: RoomSession; kind: "connecting" | "connected" | "disconnected" }
> => state.kind === "connecting" || state.kind === "connected" || state.kind === "disconnected";

const canCreateFrom = (state: RoomState): boolean =>
  state.kind === "no-room" ||
  state.kind === "expired" ||
  (state.kind === "error" && state.reason !== "config");

/** ルームの状態機械。副作用は持たず、次の状態を返すだけ。 */
export const reduceRoom = (state: RoomState, event: RoomEvent): RoomState => {
  switch (event.type) {
    case "config-invalid":
      return { kind: "error", reason: "config", message: event.message, room: null };
    case "restore":
      return isExpired(event.room, event.now)
        ? { kind: "expired", room: event.room }
        : { kind: "connecting", room: event.room };
    case "create-requested":
      return canCreateFrom(state) ? { kind: "creating" } : state;
    case "created":
      return state.kind === "creating" ? { kind: "connecting", room: event.room } : state;
    case "create-failed":
      return state.kind === "creating"
        ? { kind: "error", reason: "create", message: event.message, room: null }
        : state;
    case "socket-connecting":
      return isLive(state) ? { kind: "connecting", room: state.room } : state;
    case "socket-open":
      return isLive(state) ? { kind: "connected", room: state.room } : state;
    case "socket-closed":
      return isLive(state) ? { kind: "disconnected", room: state.room } : state;
    case "unauthorized":
      return isLive(state)
        ? { kind: "error", reason: "unauthorized", message: UNAUTHORIZED_MESSAGE, room: state.room }
        : state;
    case "gone": {
      const room = roomOf(state);
      return room && state.kind !== "error" ? { kind: "expired", room } : state;
    }
    case "storage-failed":
      return { kind: "error", reason: "storage", message: event.message, room: roomOf(state) };
    case "tick": {
      const room = roomOf(state);
      return room && isLive(state) && isExpired(room, event.now)
        ? { kind: "expired", room }
        : state;
    }
    case "end":
      return initialRoomState;
  }
};
