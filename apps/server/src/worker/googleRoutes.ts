import type { GoogleSignInError, ServerConfig } from "@gayagaya/shared";
import { clientIpKey } from "./clientIp";
import { errorResponse, jsonResponse } from "./http";
import { authenticateWithGoogle, buildAuthorizeUrl, type GoogleVerdict } from "./googleClient";
import {
  GOOGLE_CALLBACK_PATH,
  PKCE_VERIFIER_BYTES,
  SIGN_IN_COOKIE_TTL_SECONDS,
  SIGN_IN_EXPIRED_MESSAGE,
  STATE_BYTES,
  googleCredentials,
} from "./googleConfig";
import {
  clearStateCookie,
  createStateCookie,
  createVerifiedCookie,
  readSignInFlow,
} from "./googleFlow";
import { isRoomId, roomStub } from "./roomRoutes";
import { randomBase64Url, timingSafeEqual } from "./tokens";

/** 失敗は、Google の応答の文ではなく、この決まった種類だけを投稿ページに伝える。 */
const VERDICT_ERRORS: Readonly<Record<Exclude<GoogleVerdict, "ok">, GoogleSignInError>> = {
  domain: "domain",
  unverified: "unverified",
  failed: "failed",
};

/** 投稿ページへ戻す。`error` があればページがその文を出す。 */
const redirectResponse = (location: string, setCookies: readonly string[] = []): Response => {
  const response = new Response(null, {
    status: 302,
    headers: { Location: location, "Cache-Control": "no-store" },
  });
  for (const cookie of setCookies) response.headers.append("Set-Cookie", cookie);
  return response;
};

const roomPage = (roomId: string, error?: GoogleSignInError): string =>
  error === undefined ? `/r/${roomId}` : `/r/${roomId}?error=${error}`;

export const getServerConfig = (env: Env): Response => {
  const config: ServerConfig = { googleSignIn: googleCredentials(env) !== null };
  return jsonResponse(config);
};

/** `GET /api/rooms/<id>/auth/google`。state と PKCE を cookie に預け、Google の認可画面へ送る。 */
export const startGoogleSignIn = async (
  request: Request,
  env: Env,
  roomId: string,
): Promise<Response> => {
  const ipKey = await clientIpKey(request, env.SESSION_SECRET);
  const admitted = await roomStub(env, roomId).admitSignIn("start", ipKey);
  // 無いルームは、投稿ページが「ルームがありません」と出す。
  if (!admitted.ok) {
    return redirectResponse(
      roomPage(roomId, admitted.reason === "not_found" ? undefined : "limited"),
    );
  }
  const credentials = googleCredentials(env);
  if (!credentials || admitted.access !== "google") {
    return redirectResponse(roomPage(roomId, "failed"));
  }
  const flow = {
    roomId,
    state: randomBase64Url(STATE_BYTES),
    verifier: randomBase64Url(PKCE_VERIFIER_BYTES),
  };
  const location = await buildAuthorizeUrl({
    clientId: credentials.clientId,
    redirectUri: callbackUri(request),
    state: flow.state,
    verifier: flow.verifier,
  });
  return redirectResponse(location, [await createStateCookie(flow, env.SESSION_SECRET)]);
};

const callbackUri = (request: Request): string =>
  `${new URL(request.url).origin}${GOOGLE_CALLBACK_PATH}`;

/**
 * `GET /api/auth/google/callback`。Google から戻ってきた人を確かめ、条件を満たせば「確認済み」の cookie を渡す。
 * メールアドレスと Google の ID は、ここでも cookie でも保存せず、確かめたらそのまま捨てる。
 */
export const completeGoogleSignIn = async (request: Request, env: Env): Promise<Response> => {
  const flow = await readSignInFlow(request, env.SESSION_SECRET);
  // state の cookie が無いと、どのルームへ戻すかが分からない。
  if (!flow || !isRoomId(flow.roomId)) {
    const response = errorResponse(400, SIGN_IN_EXPIRED_MESSAGE);
    response.headers.append("Set-Cookie", clearStateCookie());
    return response;
  }
  const { roomId } = flow;
  const back = (error?: GoogleSignInError, extraCookies: readonly string[] = []): Response =>
    redirectResponse(roomPage(roomId, error), [clearStateCookie(), ...extraCookies]);

  const ipKey = await clientIpKey(request, env.SESSION_SECRET);
  const admitted = await roomStub(env, roomId).admitSignIn("callback", ipKey);
  if (!admitted.ok) return back(admitted.reason === "not_found" ? undefined : "limited");
  const credentials = googleCredentials(env);
  if (!credentials || admitted.access !== "google") return back("failed");

  const query = new URL(request.url).searchParams;
  if (!(await timingSafeEqual(query.get("state") ?? "", flow.state))) return back("failed");
  if (query.has("error")) return back("denied");
  const code = query.get("code") ?? "";
  if (code === "") return back("failed");

  const verdict = await authenticateWithGoogle({
    credentials,
    code,
    verifier: flow.verifier,
    redirectUri: callbackUri(request),
    allowedDomains: admitted.allowedDomains,
  });
  if (verdict !== "ok") return back(VERDICT_ERRORS[verdict]);

  const secondsLeft = Math.floor((admitted.expiresAt - Date.now()) / 1000);
  const maxAge = Math.min(SIGN_IN_COOKIE_TTL_SECONDS, secondsLeft);
  if (maxAge <= 0) return back();
  return back(undefined, [await createVerifiedCookie(roomId, maxAge, env.SESSION_SECRET)]);
};
