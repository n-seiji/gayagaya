import {
  apiErrorResponseSchema,
  createRoomOptionsSchema,
  roomCreatedSchema,
  serverConfigSchema,
  type RoomOptions,
  type ServerConfig,
} from "@gayagaya/shared";
import * as v from "valibot";
import { UserFacingError } from "./userFacingError";

const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_TOO_MANY_REQUESTS = 429;
/** サーバーの文をそのまま操作窓に出すので、長すぎるものは信用せず、決まりの文に戻す。 */
const MAX_SERVER_MESSAGE_CHARS = 200;

/** サーバーが返す `joinUrl` はアプリでは使わない (接続先と roomId から作る) ので、読まない。 */
const createdRoomSchema = v.omit(roomCreatedSchema, ["joinUrl"]);

export type CreatedRoom = Readonly<v.InferOutput<typeof createdRoomSchema>>;

/** 操作窓から来たルームの指定を、サーバーに送る前に検証する。足りない項目は既定で補う。 */
export const parseCreateRoomOptions = (raw: unknown): RoomOptions => {
  const parsed = v.safeParse(createRoomOptionsSchema, raw ?? {});
  if (!parsed.success) {
    throw new UserFacingError(parsed.issues[0]?.message ?? "The room settings aren't valid.");
  }
  return parsed.output;
};

/** `POST /api/rooms`。ホストの鍵はこの応答でしか渡されない。`publicKey` は、参加者がコメントに封をする宛先。 */
export const createRoomOnServer = async (
  serverUrl: string,
  options: RoomOptions,
  publicKey: string,
): Promise<CreatedRoom> => {
  const response = await fetch(new URL("/api/rooms", serverUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...options, publicKey }),
  });
  if (response.status === HTTP_TOO_MANY_REQUESTS || response.status === HTTP_BAD_REQUEST) {
    throw await rejectedRequest(response);
  }
  if (response.status !== HTTP_CREATED) {
    throw new Error(`Creating the room failed: HTTP ${response.status}`);
  }
  const parsed = v.safeParse(createdRoomSchema, await response.json());
  // 検証エラーは入力値を含みうるので、鍵を載せないよう中身は出さない。
  if (!parsed.success)
    throw new Error("The server's reply to creating a room has an unexpected shape.");
  return parsed.output;
};

/** `GET /api/config`。Google ログインを選べるサーバーかどうか。 */
export const fetchServerConfig = async (serverUrl: string): Promise<ServerConfig> => {
  const response = await fetch(new URL("/api/config", serverUrl));
  if (!response.ok) throw new Error(`Reading the server config failed: HTTP ${response.status}`);
  const parsed = v.safeParse(serverConfigSchema, await response.json());
  if (!parsed.success) throw new Error("The server's config has an unexpected shape.");
  return parsed.output;
};

/**
 * 作成の上限 (24 時間に 3 つまで、429) と、指定が正しくない・使えない (400) の断り。
 * 理由はサーバーの文が一番正確なので、そのまま利用者に見せる。
 */
const rejectedRequest = async (response: Response): Promise<Error> => {
  const parsed = v.safeParse(apiErrorResponseSchema, await response.json().catch(() => null));
  const message = parsed.success ? parsed.output.error : "";
  return message.length > 0 && message.length <= MAX_SERVER_MESSAGE_CHARS
    ? new UserFacingError(message)
    : new Error(`Creating the room failed: HTTP ${response.status}`);
};
