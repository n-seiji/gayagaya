import { commentTextSchema, open, type Comment, type SealedComment } from "@gayagaya/shared";
import * as v from "valibot";
import type { RoomKeys } from "./roomKeys";

/**
 * サーバーから届いた封をしたコメントを開き、平文を検証して、アプリの中の `Comment` にする。
 * 開けない・検証に通らないコメントは null (捨てる)。ログには、中身も鍵も出さず、どのコメントかだけを書く。
 */
export const openComment = async (
  sealed: SealedComment,
  keys: RoomKeys,
  roomId: string,
): Promise<Comment | null> => {
  const opened = await open(sealed.body, keys.privateKey, keys.publicKey, roomId);
  if (!opened.ok) {
    console.error(`開けないコメントを捨てました (seq ${sealed.seq})`);
    return null;
  }
  const text = v.safeParse(commentTextSchema, opened.plaintext);
  if (!text.success) {
    console.error(`本文の検証に落ちたコメントを捨てました (seq ${sealed.seq})`);
    return null;
  }
  return { ...sealed, body: text.output };
};
