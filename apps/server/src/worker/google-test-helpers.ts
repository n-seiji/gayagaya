import { SELF, env } from "cloudflare:test";
import { exportJWK, generateKeyPair, SignJWT, type JWK, type CryptoKey } from "jose";
import { vi } from "vitest";
import { ORIGIN, IP_HEADER, TEST_PUBLIC_KEY, randomIp } from "./test-helpers";

/** vitest.config.ts の bindings と同じダミー値。 */
export const TEST_CLIENT_ID = "test-client-id.apps.googleusercontent.com";
export const TEST_CLIENT_SECRET = "test-client-secret";

export const CALLBACK_URL = `${ORIGIN}/api/auth/google/callback`;
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const JWKS_ENDPOINT = "https://www.googleapis.com/oauth2/v3/certs";
const TEST_KEY_ID = "test-key-1";

export const TEST_EMAIL = "taro.secret@example.com";
export const TEST_GOOGLE_SUB = "1234567890123456789";

type Keys = Readonly<{ privateKey: CryptoKey; publicJwk: JWK }>;

const makeKeys = async (): Promise<Keys> => {
  const { privateKey, publicKey } = await generateKeyPair("RS256", { extractable: true });
  const publicJwk = { ...(await exportJWK(publicKey)), kid: TEST_KEY_ID, alg: "RS256", use: "sig" };
  return { privateKey, publicJwk };
};

/** jose は取得した鍵を覚えるので、鍵はテストファイルごとに 1 組だけ作る。 */
export const googleKeys = await makeKeys();
const strangerKeys = await makeKeys();

export type IdTokenOptions = Readonly<{
  email?: string;
  emailVerified?: unknown;
  issuer?: string;
  audience?: string;
  expiresInSeconds?: number;
  signWith?: "google" | "stranger";
}>;

export const signIdToken = (options: IdTokenOptions = {}): Promise<string> => {
  const keys = options.signWith === "stranger" ? strangerKeys : googleKeys;
  return new SignJWT({
    email: options.email ?? TEST_EMAIL,
    email_verified: options.emailVerified ?? true,
  })
    .setProtectedHeader({ alg: "RS256", kid: TEST_KEY_ID })
    .setIssuer(options.issuer ?? "https://accounts.google.com")
    .setAudience(options.audience ?? TEST_CLIENT_ID)
    .setSubject(TEST_GOOGLE_SUB)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + (options.expiresInSeconds ?? 300))
    .sign(keys.privateKey);
};

export type TokenRequest = Readonly<Record<string, string>>;

export type GoogleStub = Readonly<{
  /** トークンエンドポイントに届いたフォーム。 */
  tokenRequests: TokenRequest[];
}>;

/**
 * Google のトークンエンドポイントと JWKS だけを偽物にする。ほかの宛先への通信は、外へ出さずに失敗させる。
 * `tokenResponse` が null ならトークンエンドポイントが 400 を返す。
 */
export const stubGoogle = (tokenResponse: () => Promise<Response>): GoogleStub => {
  const tokenRequests: TokenRequest[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const href = `${url.origin}${url.pathname}`;
    if (href === JWKS_ENDPOINT) return Response.json({ keys: [googleKeys.publicJwk] });
    if (href === TOKEN_ENDPOINT) {
      tokenRequests.push(Object.fromEntries(new URLSearchParams(String(init?.body))));
      return tokenResponse();
    }
    throw new Error(`テスト中に想定外の通信: ${href}`);
  });
  return { tokenRequests };
};

export const tokenResponseWith =
  (options: IdTokenOptions = {}) =>
  async (): Promise<Response> =>
    Response.json({
      id_token: await signIdToken(options),
      access_token: "ya29.secret",
      token_type: "Bearer",
    });

/** テストの Env の Google の資格情報だけを差し替える。生成された Env には載らない任意の secret なので、型を広げる。 */
export const envWith = (
  overrides: Partial<Record<"GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET", string>>,
): Env => ({ ...env, ...overrides }) as Env;

/** 302 を追わずに GET する。 */
export const getManually = (
  pathAndQuery: string,
  headers: Record<string, string> = {},
): Promise<Response> =>
  SELF.fetch(`${ORIGIN}${pathAndQuery}`, {
    redirect: "manual",
    headers: { [IP_HEADER]: randomIp(), ...headers },
  });

/** 複数の Set-Cookie から、名前に合う `name=value` を取り出す。 */
export const cookieNamed = (res: Response, namePart: string): string | undefined =>
  res.headers
    .getSetCookie()
    .map((header) => header.split(";")[0] ?? "")
    .find((pair) => pair.includes(namePart));

/** JWT のペイロード (署名は確かめない)。cookie に何が入っているかを見るために使う。 */
export const decodePayload = (cookiePair: string): Record<string, unknown> => {
  const token = cookiePair.slice(cookiePair.indexOf("=") + 1);
  const payload = token.split(".")[1] ?? "";
  return JSON.parse(atob(payload.replaceAll("-", "+").replaceAll("_", "/"))) as Record<
    string,
    unknown
  >;
};

/** `POST /api/rooms` を JSON 本文つきで送る。 */
export const requestRoomWith = (
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> =>
  SELF.fetch(`${ORIGIN}/api/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json", [IP_HEADER]: randomIp(), ...headers },
    body: JSON.stringify({ publicKey: TEST_PUBLIC_KEY, ...(body as object) }),
  });

export const createGoogleRoom = async (allowedDomains?: readonly string[]): Promise<string> => {
  const res = await requestRoomWith({
    access: "google",
    ...(allowedDomains === undefined ? {} : { allowedDomains }),
  });
  if (res.status !== 201) throw new Error(`Google のルームを作れなかった: ${res.status}`);
  return ((await res.json()) as { roomId: string }).roomId;
};

export const startPath = (roomId: string): string => `/api/rooms/${roomId}/auth/google`;

/** ログインを始め、Google へ送られる URL と state の cookie を返す。 */
export const startSignIn = async (roomId: string, ip: string = randomIp()) => {
  const res = await getManually(startPath(roomId), { [IP_HEADER]: ip });
  const location = new URL(res.headers.get("Location") ?? "", ORIGIN);
  return { res, location, stateCookie: cookieNamed(res, "gauth") ?? "" };
};

/** Google から戻ってきた要求。`code` と、start が出した state を付ける。 */
export const callbackWith = (
  query: Readonly<Record<string, string>>,
  stateCookie: string,
  ip: string = randomIp(),
): Promise<Response> =>
  getManually(`/api/auth/google/callback?${new URLSearchParams(query)}`, {
    Cookie: stateCookie,
    [IP_HEADER]: ip,
  });
