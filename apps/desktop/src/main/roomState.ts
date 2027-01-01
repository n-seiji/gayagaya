import { canCreateRoom } from "../shared/canCreateRoom";
import type { RoomSession, RoomState } from "../shared/types";

export const initialRoomState: RoomState = { kind: "loading" };

export type RoomEvent = Readonly<
  | { type: "config-invalid"; message: string }
  | { type: "no-saved-room" }
  | { type: "restore"; room: RoomSession; now: number }
  | { type: "create-requested" }
  | { type: "created"; room: RoomSession }
  | { type: "create-failed"; message: string }
  | { type: "socket-connecting" }
  | { type: "socket-open" }
  | { type: "socket-closed" }
  | { type: "unauthorized"; message: string }
  | { type: "gone" }
  | { type: "storage-failed"; message: string; room?: RoomSession }
  | { type: "tick"; now: number }
  | { type: "end-requested" }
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

/** ルームの状態機械。副作用は持たず、次の状態を返すだけ。 */
export const reduceRoom = (state: RoomState, event: RoomEvent): RoomState => {
  switch (event.type) {
    case "config-invalid":
      return { kind: "error", reason: "config", message: event.message, room: null };
    case "no-saved-room":
      return state.kind === "loading" ? { kind: "no-room" } : state;
    case "restore":
      return isExpired(event.room, event.now)
        ? { kind: "expired", room: event.room }
        : { kind: "connecting", room: event.room };
    case "create-requested":
      return canCreateRoom(state) ? { kind: "creating" } : state;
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
        ? { kind: "error", reason: "unauthorized", message: event.message, room: state.room }
        : state;
    case "gone": {
      const room = roomOf(state);
      return room && state.kind !== "error" && state.kind !== "ending"
        ? { kind: "expired", room }
        : state;
    }
    case "storage-failed":
      return {
        kind: "error",
        reason: "storage",
        message: event.message,
        room: event.room ?? roomOf(state),
      };
    case "tick": {
      const room = roomOf(state);
      return room && isLive(state) && isExpired(room, event.now)
        ? { kind: "expired", room }
        : state;
    }
    case "end-requested": {
      // ルームを持たない状態と、すでに手放している最中は、手放すものが無い。
      const room = roomOf(state);
      return room && state.kind !== "ending" ? { kind: "ending", room } : state;
    }
    case "end":
      return { kind: "no-room" };
  }
};
