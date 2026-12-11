import { canSeal, decodeBase64Url, type MeResponse } from "@gayagaya/shared";
import { fetchMe, fetchRoomInfo } from "./api";
import { renderJoin } from "./join";
import { renderMessage } from "./message";
import { renderPosting } from "./postingPage";
import { roomKeys } from "./roomKey";
import { renderSignIn } from "./signIn";
import { clearSignInErrorFromUrl, signInErrorFromSearch } from "./signInError";
import { ENCRYPTION_UNAVAILABLE_TEXT, GENERIC_ERROR, ROOM_NOT_FOUND_TEXT } from "./texts";

/**
 * 投稿ページを出す。封のあて先は、参加したときに受け取った公開鍵 (退出するまでブラウザに持つ) にする。
 * 形は保存するときとルーム情報の検証で確かめてあるので、ここで読めないのは想定外。
 */
const showPosting = (
  root: HTMLElement,
  roomId: string,
  me: MeResponse,
  serverPublicKey: string,
): void => {
  const publicKey = decodeBase64Url(roomKeys.pin(roomId, serverPublicKey));
  if (publicKey === null) return renderMessage(root, GENERIC_ERROR, true);
  renderPosting(root, roomId, me.user, publicKey);
};

/** Google ログインから戻った理由があれば添えて、ログイン画面を出す。 */
const showSignIn = (root: HTMLElement, roomId: string): void => {
  const error = signInErrorFromSearch(window.location.search);
  clearSignInErrorFromUrl();
  renderSignIn(root, roomId, error);
};

/** ルームの画面。ルームがあるかを確かめ、参加済みなら投稿ページ、未参加なら参加画面を出す。 */
export const runRoomFlow = async (root: HTMLElement, roomId: string): Promise<void> => {
  const info = await fetchRoomInfo(roomId);
  if (info.status === "error") return renderMessage(root, info.message, true);
  // ルーム情報は誰でも読める。見つからない (404) 以外で found でないことは無いので、同じ文にそろえる。
  if (info.status !== "found") {
    roomKeys.forget(roomId);
    return renderMessage(root, ROOM_NOT_FOUND_TEXT);
  }
  // コメントは端末の中で封をしてから送る。封をできない (WebCrypto が無い) ページでは、参加しても何も送れない。
  if (!canSeal()) return renderMessage(root, ENCRYPTION_UNAVAILABLE_TEXT, true);
  const publicKey = info.data.publicKey;

  const me = await fetchMe(roomId);
  switch (me.status) {
    case "found":
      return showPosting(root, roomId, me.data, publicKey);
    case "signed-out":
      if (info.data.access === "google" && !me.verified) return showSignIn(root, roomId);
      return renderJoin(root, roomId, (joined) => showPosting(root, roomId, joined, publicKey));
    case "not-found":
      return renderMessage(root, ROOM_NOT_FOUND_TEXT);
    case "error":
      return renderMessage(root, me.message, true);
  }
};
