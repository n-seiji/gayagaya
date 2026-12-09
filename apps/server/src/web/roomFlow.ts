import type { MeResponse } from "@gayagaya/shared";
import { fetchMe, fetchRoomInfo } from "./api";
import { renderJoin } from "./join";
import { renderMessage } from "./message";
import { renderPosting } from "./postingPage";
import { ROOM_NOT_FOUND_TEXT } from "./texts";

const showPosting = (root: HTMLElement, roomId: string, me: MeResponse): void =>
  renderPosting(root, roomId, me.user);

/** ルームの画面。ルームがあるかを確かめ、参加済みなら投稿ページ、未参加なら参加画面を出す。 */
export const runRoomFlow = async (root: HTMLElement, roomId: string): Promise<void> => {
  const info = await fetchRoomInfo(roomId);
  if (info.status === "not-found") return renderMessage(root, ROOM_NOT_FOUND_TEXT);
  if (info.status === "error") return renderMessage(root, info.message, true);

  const me = await fetchMe(roomId);
  switch (me.status) {
    case "found":
      return showPosting(root, roomId, me.data);
    case "signed-out":
      return renderJoin(root, roomId, (joined) => showPosting(root, roomId, joined));
    case "not-found":
      return renderMessage(root, ROOM_NOT_FOUND_TEXT);
    case "error":
      return renderMessage(root, me.message, true);
  }
};
