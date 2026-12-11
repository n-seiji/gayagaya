import {
  apiErrorResponseSchema,
  meResponseSchema,
  meSignedOutSchema,
  commentTextSchema,
  roomInfoSchema,
  seal,
  type CreateCommentInput,
  type Direction,
  type FlowSpeed,
  type MeResponse,
  type RoomInfo,
  type SuperchatAmount,
} from "@gayagaya/shared";
import * as v from "valibot";
import type { ReactionCounts } from "./reactionBatch";
import { GENERIC_ERROR } from "./texts";

export type ApiResult<T> = Readonly<{ ok: true; data: T }> | Readonly<{ ok: false; error: string }>;

/** 取得系 API の結果。404 (ルームが無い) と 401 (参加していない) は通常の状態として分ける。 */
export type FetchResult<T> =
  | Readonly<{ status: "found"; data: T }>
  | Readonly<{ status: "not-found" }>
  | Readonly<{ status: "signed-out"; verified: boolean }>
  | Readonly<{ status: "error"; message: string }>;

/** 投稿の中身。`body` は利用者が書いた平文で、`postComment` が検証して封をしてから送る。 */
export type CommentPayload = Readonly<{
  body: string;
  direction: Direction;
  flowSpeed: FlowSpeed;
  superchatAmount: SuperchatAmount | undefined;
}>;

const parseBoundary = <T extends v.GenericSchema>(
  schema: T,
  data: unknown,
): v.InferOutput<T> | undefined => {
  const result = v.safeParse(schema, data);
  if (!result.success) {
    console.error("想定外の応答です", result.issues);
    return undefined;
  }
  return result.output;
};

const readJson = async (response: Response): Promise<unknown> => {
  try {
    return await response.json();
  } catch (error) {
    console.error("応答の JSON を読めませんでした", error);
    return undefined;
  }
};

/** サーバーが返した `{ error }` の文を取り出す。読めなければ汎用文を返す。 */
const errorMessageFrom = async (response: Response): Promise<string> => {
  const data = parseBoundary(apiErrorResponseSchema, await readJson(response));
  return data && data.error.length > 0 ? data.error : GENERIC_ERROR;
};

const roomUrl = (roomId: string, suffix = ""): string =>
  `/api/rooms/${encodeURIComponent(roomId)}${suffix}`;

/** Google ログインを始める URL。ページはここへ移るだけで、通信はしない。 */
export const googleSignInUrl = (roomId: string): string => roomUrl(roomId, "/auth/google");

const postJson = (url: string, body: unknown): Promise<Response> =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const failure = (error: unknown): Readonly<{ ok: false; error: string }> => {
  console.error(error);
  return { ok: false, error: GENERIC_ERROR };
};

/** 401 の本文から、Google ログイン済みか (あとはニックネームだけか) を読む。読めなければ未ログイン。 */
const signedOut = async (
  response: Response,
): Promise<Extract<FetchResult<never>, { status: "signed-out" }>> => {
  const body = v.safeParse(meSignedOutSchema, await readJson(response));
  return { status: "signed-out", verified: body.success && body.output.verified };
};

/** 取得系の共通処理。ステータスで状態を分け、成功した応答はスキーマで検証する。 */
const fetchChecked = async <T extends v.GenericSchema>(
  url: string,
  schema: T,
): Promise<FetchResult<v.InferOutput<T>>> => {
  try {
    const response = await fetch(url);
    if (response.status === 404) return { status: "not-found" };
    if (response.status === 401) return await signedOut(response);
    if (!response.ok) return { status: "error", message: await errorMessageFrom(response) };
    const data = parseBoundary(schema, await readJson(response));
    return data ? { status: "found", data } : { status: "error", message: GENERIC_ERROR };
  } catch (error) {
    console.error(error);
    return { status: "error", message: GENERIC_ERROR };
  }
};

export const fetchRoomInfo = (roomId: string): Promise<FetchResult<RoomInfo>> =>
  fetchChecked(roomUrl(roomId), roomInfoSchema);

/** 参加中のユーザーを取る。401 は未参加、404 はルームが消えている。 */
export const fetchMe = (roomId: string): Promise<FetchResult<MeResponse>> =>
  fetchChecked(roomUrl(roomId, "/me"), meResponseSchema);

/** ニックネームで参加する。サーバーのエラー文はそのまま返す。 */
export const join = async (roomId: string, nickname: string): Promise<ApiResult<MeResponse>> => {
  try {
    const response = await postJson(roomUrl(roomId, "/join"), { nickname });
    if (!response.ok) return { ok: false, error: await errorMessageFrom(response) };
    const data = parseBoundary(meResponseSchema, await readJson(response));
    return data ? { ok: true, data } : failure("参加の応答が不正です");
  } catch (error) {
    return failure(error);
  }
};

export const leave = async (roomId: string): Promise<ApiResult<undefined>> => {
  try {
    const response = await postJson(roomUrl(roomId, "/leave"), {});
    if (!response.ok) return { ok: false, error: await errorMessageFrom(response) };
    return { ok: true, data: undefined };
  } catch (error) {
    return failure(error);
  }
};

/**
 * 本文を検証し、ホストアプリの公開鍵あてに封をして送る。平文はこの関数から外へ出さない
 * (応答の本文も読まない。画面には送る前の平文を使う)。
 */
export const postComment = async (
  roomId: string,
  publicKey: Uint8Array<ArrayBuffer>,
  payload: CommentPayload,
): Promise<ApiResult<undefined>> => {
  const { superchatAmount, body, ...rest } = payload;
  const text = v.safeParse(commentTextSchema, body);
  if (!text.success) return { ok: false, error: text.issues[0]?.message ?? GENERIC_ERROR };
  try {
    // 型を付けて、平文の `body` を載せるとコンパイルが落ちるようにする。
    const request: CreateCommentInput = {
      ...rest,
      body: await seal(text.output, publicKey, roomId),
      clientId: crypto.randomUUID(),
      ...(superchatAmount === undefined ? {} : { superchatAmount }),
    };
    const response = await postJson(roomUrl(roomId, "/comments"), request);
    if (!response.ok) return { ok: false, error: await errorMessageFrom(response) };
    return { ok: true, data: undefined };
  } catch (error) {
    return failure(error);
  }
};

/** 1 秒ぶんのリアクションをまとめて送る。裏で送るため、失敗しても画面には出さない。 */
export const postReactions = async (roomId: string, counts: ReactionCounts): Promise<void> => {
  try {
    const response = await postJson(roomUrl(roomId, "/reactions"), { counts });
    if (!response.ok) {
      console.error(`リアクションの送信に失敗しました: HTTP ${response.status}`);
    }
  } catch (error) {
    console.error(error);
  }
};
