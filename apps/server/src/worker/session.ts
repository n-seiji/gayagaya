import { SignJWT, jwtVerify } from "jose";

export const SESSION_COOKIE_NAME = "__Host-session";

/** セッションに載せるユーザー情報 (Google の sub、メール、表示名)。 */
export type AuthUser = Readonly<{ sub: string; email: string; name: string }>;

const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

const signingKey = (secret: string): Uint8Array => new TextEncoder().encode(secret);

/**
 * セッション JWT (HS256) を発行する。テストからもこの関数で cookie を作る。
 * `ttlSeconds` はテストで期限切れを作るときだけ負の値を渡す。
 */
export const createSessionToken = async (
  user: AuthUser,
  secret: string,
  ttlSeconds: number = SESSION_TTL_SECONDS,
): Promise<string> =>
  new SignJWT({ email: user.email, name: user.name })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.sub)
    .setIssuedAt()
    .setExpirationTime(new Date(Date.now() + ttlSeconds * 1000))
    .sign(signingKey(secret));

const cookieAttributes = "HttpOnly; Secure; SameSite=Lax; Path=/";

/** `Set-Cookie` ヘッダー用の文字列を返す。 */
export const createSessionCookie = async (user: AuthUser, secret: string): Promise<string> => {
  const token = await createSessionToken(user, secret);
  return `${SESSION_COOKIE_NAME}=${token}; ${cookieAttributes}`;
};

/** cookie を消す `Set-Cookie` ヘッダー用文字列 (logout はフェーズ4で使う)。 */
export const clearSessionCookie = (): string =>
  `${SESSION_COOKIE_NAME}=; ${cookieAttributes}; Max-Age=0`;

export const verifySessionToken = async (
  token: string,
  secret: string,
): Promise<AuthUser | null> => {
  try {
    const { payload } = await jwtVerify(token, signingKey(secret), { algorithms: ["HS256"] });
    const { sub, email, name } = payload;
    if (
      typeof sub !== "string" ||
      sub.length === 0 ||
      typeof email !== "string" ||
      typeof name !== "string"
    ) {
      return null;
    }
    return { sub, email, name };
  } catch {
    return null;
  }
};

const tokenFromCookieHeader = (cookieHeader: string | null): string | null => {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${SESSION_COOKIE_NAME}=`)) {
      const value = trimmed.slice(SESSION_COOKIE_NAME.length + 1);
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

/** リクエストの cookie からセッションを検証し、ユーザー情報か null を返す。 */
export const getSessionUser = async (
  request: Request,
  secret: string,
): Promise<AuthUser | null> => {
  const token = tokenFromCookieHeader(request.headers.get("Cookie"));
  if (!token) return null;
  return verifySessionToken(token, secret);
};
