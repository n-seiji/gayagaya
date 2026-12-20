import {
  MAX_REQUEST_BODY_BYTES,
  ROOM_NOT_FOUND_MESSAGE,
  type ApiErrorCode,
} from "@gayagaya/shared";
import * as v from "valibot";

const encoder = new TextEncoder();

export const jsonResponse = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** `message` は英語の文 (ログと古いアプリ向け)。画面の文は、`code` を見て受け取った側が選ぶ。 */
export const errorResponse = (status: number, message: string, code?: ApiErrorCode): Response =>
  jsonResponse(code === undefined ? { error: message } : { error: message, code }, status);

export const roomNotFound = (): Response =>
  errorResponse(404, ROOM_NOT_FOUND_MESSAGE, "room-not-found");

/** Durable Object の上限エラー (メッセージに `exceeded` を含むもの) かどうか。 */
export const isLimitError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error);
  return /exceeded/i.test(message);
};

const FOREIGN_ORIGIN_MESSAGE = "Request blocked: the origin doesn't match.";

/** cookie で認証する状態変更 API の CSRF 対策。Origin が自分のオリジンと一致することを確かめる。 */
export const rejectForeignOrigin = (request: Request): Response | null => {
  const origin = request.headers.get("Origin");
  return origin && origin === new URL(request.url).origin
    ? null
    : errorResponse(403, FOREIGN_ORIGIN_MESSAGE);
};

/**
 * Origin があるときだけ、自分のオリジンと一致することを確かめる。ホストアプリの fetch や curl は
 * Origin を付けないので通す。ブラウザは必ず付けるので、別のページが訪問者のブラウザからルームを作らせて
 * そのネットワークの作成枠を使い切らせることは防げる。
 */
export const rejectForeignOriginIfPresent = (request: Request): Response | null => {
  const origin = request.headers.get("Origin");
  return origin === null || origin === new URL(request.url).origin
    ? null
    : errorResponse(403, FOREIGN_ORIGIN_MESSAGE);
};

const INVALID_BODY_MESSAGE = "The request isn't valid.";

/**
 * サイズ上限つきで JSON を読み、スキーマで検証する。失敗したら返すべき 4xx の Response を返す。
 * `emptyBodyAs` を渡すと、本文が空のときはその値を本文として検証する (本文を省略できる API 用)。
 */
export const parseJsonBody = async <T extends v.GenericSchema>(
  request: Request,
  schema: T,
  emptyBodyAs?: unknown,
): Promise<
  Readonly<{ ok: true; value: v.InferOutput<T> }> | Readonly<{ ok: false; response: Response }>
> => {
  const tooLarge = (): Readonly<{ ok: false; response: Response }> => ({
    ok: false,
    response: errorResponse(400, "The request is too large.", "invalid-request"),
  });
  const contentLength = request.headers.get("Content-Length");
  if (contentLength && Number(contentLength) > MAX_REQUEST_BODY_BYTES) return tooLarge();
  const rawText = await request.text();
  if (encoder.encode(rawText).length > MAX_REQUEST_BODY_BYTES) return tooLarge();

  let body: unknown;
  try {
    body = rawText === "" && emptyBodyAs !== undefined ? emptyBodyAs : JSON.parse(rawText);
  } catch {
    return { ok: false, response: errorResponse(400, INVALID_BODY_MESSAGE, "invalid-request") };
  }
  const result = v.safeParse(schema, body);
  if (!result.success) {
    return {
      ok: false,
      response: errorResponse(
        400,
        result.issues[0]?.message ?? INVALID_BODY_MESSAGE,
        "invalid-request",
      ),
    };
  }
  return { ok: true, value: result.output };
};
