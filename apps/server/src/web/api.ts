import {
  apiErrorResponseSchema,
  createCommentResponseSchema,
  meResponseSchema,
  type Direction,
  type FlowSpeed,
  type MeResponse,
  type SuperchatAmount,
} from "@nico-dou/shared";
import * as v from "valibot";
import type { ReactionCounts } from "./reactionBatch";

export const GENERIC_ERROR = "送信に失敗しました。もう一度お試しください";

export type Me = MeResponse["user"];

export type ApiResult<T> = Readonly<{ ok: true; data: T }> | Readonly<{ ok: false; error: string }>;

export type MeResult =
  | Readonly<{ status: "signed-in"; user: Me }>
  | Readonly<{ status: "signed-out" }>
  | Readonly<{ status: "error"; message: string }>;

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

/** コメントを投稿する。成功したら自分のスパチャ合計を返す。 */
export const postComment = async (payload: CommentPayload): Promise<ApiResult<number>> => {
  const { superchatAmount, ...rest } = payload;
  try {
    const response = await postJson("/api/comments", {
      ...rest,
      clientId: crypto.randomUUID(),
      ...(superchatAmount === undefined ? {} : { superchatAmount }),
    });
    if (!response.ok) return { ok: false, error: await errorMessageFrom(response) };
    const data = parseBoundary(createCommentResponseSchema, await readJson(response));
    return data ? { ok: true, data: data.superchatTotal } : failure("投稿の応答が不正です");
  } catch (error) {
    return failure(error);
  }
};

/** 1 秒ぶんのリアクションをまとめて送る。裏で送るため、失敗しても画面には出さない。 */
export const postReactions = async (counts: ReactionCounts): Promise<void> => {
  try {
    const response = await postJson("/api/reactions", { counts });
    if (!response.ok) {
      console.error(`リアクションの送信に失敗しました: HTTP ${response.status}`);
    }
  } catch (error) {
    console.error(error);
  }
};

export const logout = async (): Promise<ApiResult<undefined>> => {
  try {
    const response = await fetch("/auth/logout", { method: "POST" });
    if (!response.ok) return { ok: false, error: await errorMessageFrom(response) };
    return { ok: true, data: undefined };
  } catch (error) {
    return failure(error);
  }
};

/** ログイン中のユーザーを取る。401 は未ログイン、それ以外の失敗は文言付きで返す。 */
export const fetchMe = async (): Promise<MeResult> => {
  try {
    const response = await fetch("/api/me");
    if (response.status === 401) return { status: "signed-out" };
    if (!response.ok) return { status: "error", message: await errorMessageFrom(response) };
    const data = parseBoundary(meResponseSchema, await readJson(response));
    return data
      ? { status: "signed-in", user: data.user }
      : { status: "error", message: GENERIC_ERROR };
  } catch (error) {
    console.error(error);
    return { status: "error", message: GENERIC_ERROR };
  }
};
