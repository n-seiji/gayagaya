import {
  MAX_REQUEST_BODY_BYTES,
  createCommentRequestSchema,
  createReactionRequestSchema,
  type MeResponse,
} from "@nico-dou/shared";
import * as v from "valibot";
import {
  defaultGoogleAuthDependencies,
  handleGoogleCallback,
  handleGoogleLogout,
  handleGoogleStart,
  type GoogleAuthDependencies,
} from "./auth";
import { isHostAuthorized, issueWsTicket, verifyWsTicket } from "./host-auth";
import { Room } from "./room";
import { getSessionUser } from "./session";

export { Room };

const ROOM_INSTANCE_NAME = "main";

const jsonResponse = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const errorResponse = (status: number, message: string): Response =>
  jsonResponse({ error: message }, status);

/** Durable Object の上限エラー (メッセージに `exceeded` を含むもの) かどうか。 */
const isLimitError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error);
  return /exceeded/i.test(message);
};

const encoder = new TextEncoder();

// GOOGLE_CLIENT_ID は wrangler.jsonc では空文字プレースホルダーのため生成型が "" になる。実行時は文字列として扱う。
type WorkerEnv = Omit<Env, "GOOGLE_CLIENT_ID"> & Readonly<{ GOOGLE_CLIENT_ID: string }>;

/**
 * Worker の fetch ハンドラを作る。本番は既定の Google 依存で配線し、
 * テストはローカル JWKS とモック交換を注入して HTTP 境界で観測するためにこの関数を使う。
 */

export const createWorkerFetch =
  (googleAuth: GoogleAuthDependencies = defaultGoogleAuthDependencies) =>
  async (request: Request, env: WorkerEnv): Promise<Response> => {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    try {
      // Google ログイン (認可コードフロー)。検証は auth.ts の 1 か所で行う。
      if (path === "/auth/google/start" && method === "GET") {
        return handleGoogleStart(request, env);
      }

      if (path === "/auth/google/callback" && method === "GET") {
        const stub = env.ROOM.getByName(ROOM_INSTANCE_NAME);
        return handleGoogleCallback(request, env, stub, googleAuth);
      }

      if (path === "/auth/logout" && method === "POST") {
        return handleGoogleLogout(request);
      }
      // ホスト向け WebSocket。チケットで認証してから DO へアップグレードを中継する。
      if (path === "/api/host/ws" && method === "GET") {
        const ticket = url.searchParams.get("ticket") ?? "";
        if (!(await verifyWsTicket(ticket, env.SESSION_SECRET))) {
          return errorResponse(401, "認証が必要です");
        }
        const stub = env.ROOM.getByName(ROOM_INSTANCE_NAME);
        return stub.fetch(request);
      }

      // ホスト向け API は Bearer 認証 (Origin チェックは cookie 認証の API だけに適用する)。
      if (path === "/api/host/ws-ticket" && method === "POST") {
        if (!(await isHostAuthorized(request, env.HOST_TOKEN))) {
          return errorResponse(401, "認証が必要です");
        }
        const ticket = await issueWsTicket(env.SESSION_SECRET);
        return jsonResponse({ ticket });
      }

      if (path.startsWith("/api/host/comments/") && method === "DELETE") {
        if (!(await isHostAuthorized(request, env.HOST_TOKEN))) {
          return errorResponse(401, "認証が必要です");
        }
        const rawId = path.slice("/api/host/comments/".length);
        if (!rawId || rawId.includes("/")) {
          return errorResponse(404, "見つかりません");
        }
        let id: string;
        try {
          id = decodeURIComponent(rawId);
        } catch {
          return errorResponse(404, "見つかりません");
        }
        const stub = env.ROOM.getByName(ROOM_INSTANCE_NAME);
        // 存在しないコメントの削除も 204 にする (設計書 6.2 の表どおり。冪等に扱う)。
        await stub.deleteComment(id);
        return new Response(null, { status: 204 });
      }

      if (path === "/api/me" && method === "GET") {
        const user = await getSessionUser(request, env.SESSION_SECRET);
        if (!user) return errorResponse(401, "ログインが必要です");
        const stub = env.ROOM.getByName(ROOM_INSTANCE_NAME);
        const me = await stub.getUser(user);
        const body: MeResponse = {
          user: { name: me.name, email: me.email, superchatTotal: me.superchatTotal },
        };
        return jsonResponse(body);
      }

      if (path === "/api/comments" && method === "POST") {
        const user = await getSessionUser(request, env.SESSION_SECRET);
        if (!user) return errorResponse(401, "ログインが必要です");
        // 状態を変える session 付き API の CSRF 対策。Origin が自分のオリジンと一致することを確かめる。
        const origin = request.headers.get("Origin");
        if (!origin || origin !== url.origin) {
          return errorResponse(403, "Origin が一致しません");
        }
        const contentLength = request.headers.get("Content-Length");
        if (contentLength && Number(contentLength) > MAX_REQUEST_BODY_BYTES) {
          return errorResponse(400, "リクエストが大きすぎます");
        }
        const rawText = await request.text();
        if (encoder.encode(rawText).length > MAX_REQUEST_BODY_BYTES) {
          return errorResponse(400, "リクエストが大きすぎます");
        }
        let body: unknown;
        try {
          body = JSON.parse(rawText);
        } catch {
          return errorResponse(400, "リクエストの形式が正しくありません");
        }
        // flowSpeed もここで検証され、省略時は normal が補われる (設計書 4.4、6.1)。
        const result = v.safeParse(createCommentRequestSchema, body);
        if (!result.success) {
          return errorResponse(
            400,
            result.issues[0]?.message ?? "リクエストの形式が正しくありません",
          );
        }
        const stub = env.ROOM.getByName(ROOM_INSTANCE_NAME);
        const posted = await stub.postComment(user, result.output);
        if (!posted.ok) {
          return errorResponse(429, "投稿の間隔が短すぎます");
        }
        return jsonResponse(
          { comment: posted.comment, superchatTotal: posted.superchatTotal },
          201,
        );
      }

      if (path === "/api/reactions" && method === "POST") {
        const user = await getSessionUser(request, env.SESSION_SECRET);
        if (!user) return errorResponse(401, "ログインが必要です");
        // 状態を変える session 付き API の CSRF 対策。Origin が自分のオリジンと一致することを確かめる。
        const origin = request.headers.get("Origin");
        if (!origin || origin !== url.origin) {
          return errorResponse(403, "Origin が一致しません");
        }
        const contentLength = request.headers.get("Content-Length");
        if (contentLength && Number(contentLength) > MAX_REQUEST_BODY_BYTES) {
          return errorResponse(400, "リクエストが大きすぎます");
        }
        const rawText = await request.text();
        if (encoder.encode(rawText).length > MAX_REQUEST_BODY_BYTES) {
          return errorResponse(400, "リクエストが大きすぎます");
        }
        let body: unknown;
        try {
          body = JSON.parse(rawText);
        } catch {
          return errorResponse(400, "リクエストの形式が正しくありません");
        }
        const result = v.safeParse(createReactionRequestSchema, body);
        if (!result.success) {
          return errorResponse(
            400,
            result.issues[0]?.message ?? "リクエストの形式が正しくありません",
          );
        }
        const stub = env.ROOM.getByName(ROOM_INSTANCE_NAME);
        const posted = await stub.postReactions(user, result.output.counts);
        if (!posted.ok) {
          return errorResponse(429, "リアクションの間隔が短すぎます");
        }
        return new Response(null, { status: 204 });
      }

      return errorResponse(404, "見つかりません");
    } catch (error) {
      if (isLimitError(error)) {
        console.error(error);
        return errorResponse(503, "本日の上限に達しました");
      }
      console.error(error);
      return errorResponse(500, "サーバーエラーが発生しました");
    }
  };

export default { fetch: createWorkerFetch() } satisfies ExportedHandler<Env>;
