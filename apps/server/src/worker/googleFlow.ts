import { SignJWT, jwtVerify } from "jose";
import { clearCookie, readCookie, setCookie, signingKey } from "./cookies";
import {
  SIGN_IN_COOKIE_TTL_SECONDS,
  SIGN_IN_STATE_AUDIENCE,
  SIGN_IN_STATE_COOKIE,
  SIGN_IN_VERIFIED_AUDIENCE,
  verifiedCookieName,
} from "./googleConfig";

/** ログインを始めた時点で決めて、完了まで cookie に持っておく値。 */
export type SignInFlow = Readonly<{ roomId: string; state: string; verifier: string }>;

const sign = (
  audience: string,
  claims: Record<string, string>,
  ttlSeconds: number,
  secret: string,
): Promise<string> =>
  new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(signingKey(secret));

/** 署名・期限・用途 (`aud`) を確かめて、中身を返す。どれかが違えば null。 */
const verify = async (
  token: string | null,
  audience: string,
  secret: string,
): Promise<Record<string, unknown> | null> => {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, signingKey(secret), {
      algorithms: ["HS256"],
      audience,
    });
    return payload;
  } catch {
    // 期限切れや改ざんは通常の「ログインしていない」扱い。
    return null;
  }
};

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

export const createStateCookie = async (flow: SignInFlow, secret: string): Promise<string> =>
  setCookie(
    SIGN_IN_STATE_COOKIE,
    await sign(SIGN_IN_STATE_AUDIENCE, { ...flow }, SIGN_IN_COOKIE_TTL_SECONDS, secret),
    SIGN_IN_COOKIE_TTL_SECONDS,
  );

export const clearStateCookie = (): string => clearCookie(SIGN_IN_STATE_COOKIE);

export const readSignInFlow = async (
  request: Request,
  secret: string,
): Promise<SignInFlow | null> => {
  const payload = await verify(
    readCookie(request.headers.get("Cookie"), SIGN_IN_STATE_COOKIE),
    SIGN_IN_STATE_AUDIENCE,
    secret,
  );
  const { roomId, state, verifier } = payload ?? {};
  return isNonEmptyString(roomId) && isNonEmptyString(state) && isNonEmptyString(verifier)
    ? { roomId, state, verifier }
    : null;
};

/**
 * 「このブラウザは Google でログインし、条件を満たした」という印。中身はルーム ID だけで、
 * メールアドレスも Google の ID も入れない。期限はログインからニックネームを決めるまでの時間。
 */
export const createVerifiedCookie = async (
  roomId: string,
  maxAgeSeconds: number,
  secret: string,
): Promise<string> =>
  setCookie(
    verifiedCookieName(roomId),
    await sign(SIGN_IN_VERIFIED_AUDIENCE, { roomId }, maxAgeSeconds, secret),
    maxAgeSeconds,
  );

/** ブラウザに cookie を捨てさせるだけ。署名は期限まで有効なので、捨てないクライアントは使い続けられる (使い切りにはならない)。 */
export const clearVerifiedCookie = (roomId: string): string =>
  clearCookie(verifiedCookieName(roomId));

export const hasVerifiedCookie = async (
  request: Request,
  roomId: string,
  secret: string,
): Promise<boolean> => {
  const payload = await verify(
    readCookie(request.headers.get("Cookie"), verifiedCookieName(roomId)),
    SIGN_IN_VERIFIED_AUDIENCE,
    secret,
  );
  return payload?.["roomId"] === roomId;
};
