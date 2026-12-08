import { SignJWT, createRemoteJWKSet, jwtVerify, type LocalJWKSet, type RemoteJWKSet } from "jose";
import { timingSafeEqual } from "./host-auth";
import { clearSessionCookie, createSessionCookie, type AuthUser } from "./session";

/** Google ログインの短命 cookie。属性はセッション cookie と同じ方針 (`__Host-`) にそろえる。 */
export const GOOGLE_OAUTH_COOKIE_NAME = "__Host-google-oauth";

const GOOGLE_AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUER = "https://accounts.google.com";
const GOOGLE_SCOPE = "openid email profile";

const OAUTH_COOKIE_TTL_SECONDS = 10 * 60;
const cookieAttributes = "HttpOnly; Secure; SameSite=Lax; Path=/";

/** トークンエンドポイントへ送る交換パラメータ。テストではこれを受けて ID トークンを返す。 */
export type TokenExchangeInput = Readonly<{
  code: string;
  codeVerifier: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
}>;

/**
 * Google への依存 (JWKS とトークン交換)。本番は `defaultGoogleAuthDependencies` を配線し、
 * テストはローカル鍵対の JWKS とモック交換を注入できるようにするための差し替え点。
 */
/** JWKS 解決関数。本番は remote、テストは local を渡せるよう両方の union で受ける。 */
export type JwksResolver = RemoteJWKSet | LocalJWKSet;

/** Google ログインが必要な env の形。wrangler の生成型 (`GOOGLE_CLIENT_ID: ""`) に縛られない構造型で受ける。 */
export type GoogleAuthEnv = Readonly<{
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  SESSION_SECRET: string;
}>;

export type GoogleAuthDependencies = Readonly<{
  jwks: JwksResolver;
  exchangeCodeForIdToken: (input: TokenExchangeInput) => Promise<string>;
}>;

const exchangeCodeWithGoogle = async (input: TokenExchangeInput): Promise<string> => {
  const response = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: input.clientId,
      client_secret: input.clientSecret,
      code_verifier: input.codeVerifier,
    }),
  });
  if (!response.ok) {
    throw new Error(`Google token endpoint failed: ${response.status}`);
  }
  const data = (await response.json()) as { id_token?: unknown };
  if (typeof data.id_token !== "string" || data.id_token.length === 0) {
    throw new Error("Google token endpoint did not return an id_token");
  }
  return data.id_token;
};

/** 本番配線。ID トークンの検証は jose の `createRemoteJWKSet` に任せる。 */
export const defaultGoogleAuthDependencies: GoogleAuthDependencies = {
  jwks: createRemoteJWKSet(new URL(GOOGLE_JWKS_URL)),
  exchangeCodeForIdToken: exchangeCodeWithGoogle,
};

const signingKey = (secret: string): Uint8Array => new TextEncoder().encode(secret);

const toBase64Url = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll(/=+$/g, "");
};

const randomBase64Url = (byteLength: number): string => {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
};

const sha256Base64Url = async (value: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return toBase64Url(new Uint8Array(digest));
};

const jsonError = (status: number, message: string): Response =>
  new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const oauthCookieValue = (cookieHeader: string | null): string | null => {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${GOOGLE_OAUTH_COOKIE_NAME}=`)) {
      const value = trimmed.slice(GOOGLE_OAUTH_COOKIE_NAME.length + 1);
      if (value.length === 0) return null;
      try {
        return decodeURIComponent(value);
      } catch {
        return null;
      }
    }
  }
  return null;
};

const clearOAuthCookie = (): string =>
  `${GOOGLE_OAUTH_COOKIE_NAME}=; ${cookieAttributes}; Max-Age=0`;

type OAuthState = Readonly<{ state: string; nonce: string; codeVerifier: string }>;

/** state、nonce、PKCE code_verifier を署名付き短命 cookie に入れ、Google へリダイレクトする。 */
export const handleGoogleStart = async (
  request: Request,
  env: Pick<GoogleAuthEnv, "GOOGLE_CLIENT_ID" | "SESSION_SECRET">,
): Promise<Response> => {
  const url = new URL(request.url);
  const state = randomBase64Url(32);
  const nonce = randomBase64Url(32);
  const codeVerifier = randomBase64Url(32);
  const codeChallenge = await sha256Base64Url(codeVerifier);

  const token = await new SignJWT({ state, nonce, code_verifier: codeVerifier })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(new Date(Date.now() + OAUTH_COOKIE_TTL_SECONDS * 1000))
    .sign(signingKey(env.SESSION_SECRET));

  const authorizationUrl = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
  authorizationUrl.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  authorizationUrl.searchParams.set("redirect_uri", `${url.origin}/auth/google/callback`);
  authorizationUrl.searchParams.set("response_type", "code");
  authorizationUrl.searchParams.set("scope", GOOGLE_SCOPE);
  authorizationUrl.searchParams.set("state", state);
  authorizationUrl.searchParams.set("nonce", nonce);
  authorizationUrl.searchParams.set("code_challenge", codeChallenge);
  authorizationUrl.searchParams.set("code_challenge_method", "S256");

  return new Response(null, {
    status: 302,
    headers: {
      Location: authorizationUrl.toString(),
      "Set-Cookie": `${GOOGLE_OAUTH_COOKIE_NAME}=${token}; ${cookieAttributes}; Max-Age=${OAUTH_COOKIE_TTL_SECONDS}`,
    },
  });
};

const verifyOAuthStateCookie = async (
  request: Request,
  secret: string,
): Promise<OAuthState | null> => {
  const token = oauthCookieValue(request.headers.get("Cookie"));
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, signingKey(secret), { algorithms: ["HS256"] });
    const { state, nonce, code_verifier: codeVerifier } = payload;
    if (
      typeof state !== "string" ||
      state.length === 0 ||
      typeof nonce !== "string" ||
      nonce.length === 0 ||
      typeof codeVerifier !== "string" ||
      codeVerifier.length === 0
    ) {
      return null;
    }
    return { state, nonce, codeVerifier };
  } catch {
    return null;
  }
};

/** ユーザーを upsert できる Durable Object の RPC の形。 */
export type UserUpserter = Readonly<{ upsertUser: (user: AuthUser) => Promise<unknown> }>;

const verifyIdToken = async (
  idToken: string,
  expectedNonce: string,
  clientId: string,
  jwks: JwksResolver,
): Promise<AuthUser> => {
  const { payload } = await jwtVerify(idToken, jwks, {
    issuer: GOOGLE_ISSUER,
    audience: clientId,
    algorithms: ["RS256"],
  });
  if (typeof payload.nonce !== "string" || !(await timingSafeEqual(payload.nonce, expectedNonce))) {
    throw new Error("ID token nonce did not match");
  }
  if (payload.email_verified !== true) {
    throw new Error("ID token email_verified is not true");
  }
  const { sub, email, name } = payload;
  if (
    typeof sub !== "string" ||
    sub.length === 0 ||
    typeof email !== "string" ||
    email.length === 0
  ) {
    throw new Error("ID token is missing sub or email");
  }
  return { sub, email, name: typeof name === "string" && name.length > 0 ? name : email };
};

/**
 * state を照合し、code を交換して ID トークンを検証する。検証をここ 1 か所にまとめる
 * (後で `@miive.jp` 制限を足す場合もこの関数だけを直す想定)。
 */
export const handleGoogleCallback = async (
  request: Request,
  env: GoogleAuthEnv,
  room: UserUpserter,
  dependencies: GoogleAuthDependencies,
): Promise<Response> => {
  const url = new URL(request.url);

  if (url.searchParams.has("error")) {
    return jsonError(400, "ログインに失敗しました");
  }
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) {
    return jsonError(400, "ログインに失敗しました");
  }

  const oauthState = await verifyOAuthStateCookie(request, env.SESSION_SECRET);
  if (!oauthState || !(await timingSafeEqual(state, oauthState.state))) {
    return jsonError(400, "ログインに失敗しました");
  }

  let user: AuthUser;
  try {
    const idToken = await dependencies.exchangeCodeForIdToken({
      code,
      codeVerifier: oauthState.codeVerifier,
      redirectUri: `${url.origin}/auth/google/callback`,
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    });
    user = await verifyIdToken(idToken, oauthState.nonce, env.GOOGLE_CLIENT_ID, dependencies.jwks);
  } catch (error) {
    console.error(error);
    return jsonError(401, "ログインに失敗しました");
  }

  await room.upsertUser(user);
  const sessionCookie = await createSessionCookie(user, env.SESSION_SECRET);
  const headers = new Headers({ Location: `${url.origin}/` });
  headers.append("Set-Cookie", sessionCookie);
  headers.append("Set-Cookie", clearOAuthCookie());
  return new Response(null, { status: 302, headers });
};

/** ログアウト。状態を変える session 付き API として Origin の一致を確認する。 */
export const handleGoogleLogout = (request: Request): Response => {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  if (!origin || origin !== url.origin) {
    return jsonError(403, "Origin が一致しません");
  }
  return new Response(null, {
    status: 204,
    headers: { "Set-Cookie": clearSessionCookie() },
  });
};
