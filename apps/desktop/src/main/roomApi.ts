import {
  apiErrorResponseSchema,
  createRoomOptionsSchema,
  isApiErrorCode,
  roomCreatedSchema,
  serverConfigSchema,
  type RoomOptions,
  type ServerConfig,
} from "@gayagaya/shared";
import * as v from "valibot";
import type { MainTexts } from "./texts";
import { UserFacingError } from "./userFacingError";

const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_TOO_MANY_REQUESTS = 429;
/** サーバーが返す `joinUrl` はアプリでは使わない (接続先と roomId から作る) ので、読まない。 */
const createdRoomSchema = v.omit(roomCreatedSchema, ["joinUrl"]);

export type CreatedRoom = Readonly<v.InferOutput<typeof createdRoomSchema>>;

/**
 * 検証が落ちた指定の理由を、端末の言語の文にする。スキーマの文は英語なので使わず、落ち方 (種類と場所) で選ぶ。
 * 許可ドメインの欄は、書式、個数、Google ログインの有無の 3 通り。それ以外 (型の違いなど) は操作窓から来ない形なので、決まりの文にする。
 */
const roomSettingsProblem = (issue: v.BaseIssue<unknown>, texts: MainTexts): string => {
  if (issue.type === "max_length") return texts.domainsTooMany;
  if (issue.type !== "check") return texts.roomSettingsInvalid;
  return issue.path === undefined ? texts.domainsNeedGoogle : texts.domainFormat;
};

/** 操作窓から来たルームの指定を、サーバーに送る前に検証する。足りない項目は既定で補う。 */
export const parseCreateRoomOptions = (raw: unknown, texts: MainTexts): RoomOptions => {
  const parsed = v.safeParse(createRoomOptionsSchema, raw ?? {});
  if (!parsed.success) {
    const [issue] = parsed.issues;
    throw new UserFacingError(
      issue ? roomSettingsProblem(issue, texts) : texts.roomSettingsInvalid,
    );
  }
  return parsed.output;
};

/** `POST /api/rooms`。ホストの鍵はこの応答でしか渡されない。`publicKey` は、参加者がコメントに封をする宛先。 */
export const createRoomOnServer = async (
  serverUrl: string,
  options: RoomOptions,
  publicKey: string,
  texts: MainTexts,
): Promise<CreatedRoom> => {
  const response = await fetch(new URL("/api/rooms", serverUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...options, publicKey }),
  });
  if (response.status === HTTP_TOO_MANY_REQUESTS || response.status === HTTP_BAD_REQUEST) {
    throw await rejectedRequest(response, texts);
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
 * サーバーは閲覧者の言語を知らないので、応答の `code` に当たる文をここで選ぶ。code が無い・知らないものは、決まりの文にする。
 */
const rejectedRequest = async (response: Response, texts: MainTexts): Promise<Error> => {
  const parsed = v.safeParse(apiErrorResponseSchema, await response.json().catch(() => null));
  const code = parsed.success ? parsed.output.code : undefined;
  const message = isApiErrorCode(code) ? texts.createRoomErrors[code] : undefined;
  return message === undefined
    ? new Error(`Creating the room failed: HTTP ${response.status}`)
    : new UserFacingError(message);
};
