import {
  MAX_REQUEST_BODY_BYTES,
  ROOM_NOT_FOUND_MESSAGE,
  type ApiErrorCode,
} from "@gayagaya/shared";
import * as v from "valibot";

export const jsonResponse = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" },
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

const CSP_HEADER = "Content-Security-Policy";

/** CSP (`public/_headers`) の接続先に、このホストの wss: を足した応答を返す。CSP が無ければ (開発サーバー) 何も変えない。 */
export const allowSocket = (response: Response, host: string): Response => {
  const csp = response.headers.get(CSP_HEADER);
  if (csp === null) return response;
  const copy = new Response(response.body, response);
  copy.headers.set(
    CSP_HEADER,
    csp.replace("connect-src 'self'", `connect-src 'self' wss://${host}`),
  );
  return copy;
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

/** 本文を読む。上限を超えたら、そこで読むのをやめて null を返す (Content-Length の無い本文を、全部メモリに載せないため)。 */
const readBody = async (request: Request): Promise<string | null> => {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_REQUEST_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
};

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
  const rawText = await readBody(request);
  if (rawText === null) return tooLarge();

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
