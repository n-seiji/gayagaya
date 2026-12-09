import { roomCreatedSchema } from "@gayagaya/shared";
import * as v from "valibot";

const HTTP_CREATED = 201;

/** サーバーが返す `joinUrl` はアプリでは使わない (接続先と roomId から作る) ので、読まない。 */
const createdRoomSchema = v.omit(roomCreatedSchema, ["joinUrl"]);

export type CreatedRoom = Readonly<v.InferOutput<typeof createdRoomSchema>>;

/** `POST /api/rooms`。ホストの鍵はこの応答でしか渡されない。 */
export const createRoomOnServer = async (serverUrl: string): Promise<CreatedRoom> => {
  const response = await fetch(new URL("/api/rooms", serverUrl), { method: "POST" });
  if (response.status !== HTTP_CREATED) {
    throw new Error(`ルームの作成に失敗しました: HTTP ${response.status}`);
  }
  const parsed = v.safeParse(createdRoomSchema, await response.json());
  // 検証エラーは入力値を含みうるので、鍵を載せないよう中身は出さない。
  if (!parsed.success) throw new Error("ルーム作成の応答の形が正しくありません");
  return parsed.output;
};
