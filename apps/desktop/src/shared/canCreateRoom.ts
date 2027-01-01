import type { RoomState } from "./types";

/**
 * 新しいルームを作れる状態か。作ると保存済みのルームと鍵を上書きするので、まだ使えるものがある状態では作らせない。
 * 保存エラー (ルームあり) は、空き容量を空けて開き直せば元のルームの未確認コメントを受け取れるので作らせない。
 * ルームを読み込めなかった保存エラー (ルームなし) は、守るべき鍵が手元に無いので作らせる。
 * 鍵が合わないルームは、その鍵がもう使えないので作らせてよい。
 * 保存されたルームを読み込んでいる間 (`loading`) と、ルームを手放している最中 (`ending`) は、どちらも保存済みの鍵がまだ手元にあるので作らせない。
 */
export const canCreateRoom = (state: RoomState): boolean => {
  switch (state.kind) {
    case "no-room":
    case "expired":
      return true;
    case "error":
      if (state.reason === "config") return false;
      return state.reason === "storage" ? state.room === null : true;
    default:
      return false;
  }
};
