import type { SessionUser } from "@gaya/shared";
import { SignJWT, jwtVerify } from "jose";

/** 検証済みのセッション。ルーム ID は cookie の名前と署名の両方で縛る。 */
export type Session = Readonly<{ roomId: string; user: SessionUser }>;

const COOKIE_ATTRIBUTES = "HttpOnly; Secure; SameSite=Lax; Path=/";

/** ルームごとに別の cookie にして、別ルームの参加が混ざらないようにする。 */
export const sessionCookieName = (roomId: string): string => `__Host-gaya-${roomId}`;

const signingKey = (secret: string): Uint8Array => new TextEncoder().encode(secret);

/** セッション JWT (HS256) を発行する。有効期限はルームの寿命に合わせる。 */
export const createSessionToken = async (
  session: Session,
  expiresAt: number,
  secret: string,
): Promise<string> =>
  new SignJWT({ roomId: session.roomId, nickname: session.user.name })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(session.user.id)
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt / 1000))
    .sign(signingKey(secret));

/** `Set-Cookie` ヘッダー用の文字列を返す。 */
export const createSessionCookie = async (
  session: Session,
  expiresAt: number,
  secret: string,
): Promise<string> => {
  const token = await createSessionToken(session, expiresAt, secret);
  const maxAge = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  return `${sessionCookieName(session.roomId)}=${token}; ${COOKIE_ATTRIBUTES}; Max-Age=${maxAge}`;
};

export const clearSessionCookie = (roomId: string): string =>
  `${sessionCookieName(roomId)}=; ${COOKIE_ATTRIBUTES}; Max-Age=0`;

const tokenFromCookieHeader = (cookieHeader: string | null, name: string): string | null => {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${name}=`)) {
      const value = trimmed.slice(name.length + 1);
      return value.length > 0 ? value : null;
    }
  }
  return null;
};

/** そのルームの cookie からセッションを検証する。署名・期限・ルーム ID のどれかが違えば null。 */
export const getSession = async (
  request: Request,
  roomId: string,
  secret: string,
): Promise<Session | null> => {
  const token = tokenFromCookieHeader(request.headers.get("Cookie"), sessionCookieName(roomId));
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, signingKey(secret), { algorithms: ["HS256"] });
    const { sub, nickname } = payload;
    if (
      payload["roomId"] !== roomId ||
      typeof sub !== "string" ||
      sub.length === 0 ||
      typeof nickname !== "string"
    ) {
      return null;
    }
    return { roomId, user: { id: sub, name: nickname } };
  } catch {
    // 期限切れや改ざんは通常の未ログイン扱い。
    return null;
  }
};
