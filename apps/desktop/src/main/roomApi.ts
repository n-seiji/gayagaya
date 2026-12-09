import { roomCreatedSchema, type RoomCreated } from "@gaya/shared";
import * as v from "valibot";

const HTTP_CREATED = 201;

/** `POST /api/rooms`。ホストの鍵はこの応答でしか渡されない。 */
export const createRoomOnServer = async (serverUrl: string): Promise<RoomCreated> => {
  const response = await fetch(new URL("/api/rooms", serverUrl), { method: "POST" });
  if (response.status !== HTTP_CREATED) {
    throw new Error(`ルームの作成に失敗しました: HTTP ${response.status}`);
  }
  const parsed = v.safeParse(roomCreatedSchema, await response.json());
  // 検証エラーは入力値を含みうるので、鍵を載せないよう中身は出さない。
  if (!parsed.success) throw new Error("ルーム作成の応答の形が正しくありません");
  return parsed.output;
};
