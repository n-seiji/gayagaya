import { apiErrorResponseSchema, roomCreatedSchema } from "@gayagaya/shared";
import * as v from "valibot";
import { UserFacingError } from "./userFacingError";

const HTTP_CREATED = 201;
const HTTP_TOO_MANY_REQUESTS = 429;
/** サーバーの文をそのまま操作窓に出すので、長すぎるものは信用せず、決まりの文に戻す。 */
const MAX_SERVER_MESSAGE_CHARS = 200;

/** サーバーが返す `joinUrl` はアプリでは使わない (接続先と roomId から作る) ので、読まない。 */
const createdRoomSchema = v.omit(roomCreatedSchema, ["joinUrl"]);

export type CreatedRoom = Readonly<v.InferOutput<typeof createdRoomSchema>>;

/** `POST /api/rooms`。ホストの鍵はこの応答でしか渡されない。 */
export const createRoomOnServer = async (serverUrl: string): Promise<CreatedRoom> => {
  const response = await fetch(new URL("/api/rooms", serverUrl), { method: "POST" });
  if (response.status === HTTP_TOO_MANY_REQUESTS) throw await tooManyRequests(response);
  if (response.status !== HTTP_CREATED) {
    throw new Error(`Creating the room failed: HTTP ${response.status}`);
  }
  const parsed = v.safeParse(createdRoomSchema, await response.json());
  // 検証エラーは入力値を含みうるので、鍵を載せないよう中身は出さない。
  if (!parsed.success)
    throw new Error("The server's reply to creating a room has an unexpected shape.");
  return parsed.output;
};

/** 作成の上限 (24 時間に 3 つまで) の 429。理由はサーバーの文が一番正確なので、そのまま利用者に見せる。 */
const tooManyRequests = async (response: Response): Promise<Error> => {
  const parsed = v.safeParse(apiErrorResponseSchema, await response.json().catch(() => null));
  const message = parsed.success ? parsed.output.error : "";
  return message.length > 0 && message.length <= MAX_SERVER_MESSAGE_CHARS
    ? new UserFacingError(message)
    : new Error(`Creating the room failed: HTTP ${response.status}`);
};
