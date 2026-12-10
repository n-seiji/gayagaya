import type { SessionUser } from "@gayagaya/shared";
import { SignJWT, jwtVerify } from "jose";
import { clearCookie, readCookie, setCookie, signingKey } from "./cookies";

/** 検証済みのセッション。ルーム ID は cookie の名前と署名の両方で縛る。 */
export type Session = Readonly<{ roomId: string; user: SessionUser }>;

/** ルームごとに別の cookie にして、別ルームの参加が混ざらないようにする。 */
const sessionCookieName = (roomId: string): string => `__Host-gayagaya-${roomId}`;

/** セッション JWT (HS256) を発行する。有効期限はルームの寿命に合わせる。 */
const createSessionToken = async (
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
  return setCookie(sessionCookieName(session.roomId), token, (expiresAt - Date.now()) / 1000);
};

export const clearSessionCookie = (roomId: string): string =>
  clearCookie(sessionCookieName(roomId));

/** そのルームの cookie からセッションを検証する。署名・期限・ルーム ID のどれかが違えば null。 */
export const getSession = async (
  request: Request,
  roomId: string,
  secret: string,
): Promise<Session | null> => {
  const token = readCookie(request.headers.get("Cookie"), sessionCookieName(roomId));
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
