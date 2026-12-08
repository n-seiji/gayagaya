import { SignJWT, jwtVerify } from "jose";

/**
 * 定数時間での文字列比較。SHA-256 で両者を等長のダイジェストにしてから
 * 全バイトを必ず比較する (early return しない) ことで、トークンの部分一致を
 * タイミングから推測されないようにする。conf-board のものを写した。
 */
export const timingSafeEqual = async (a: string, b: string): Promise<boolean> => {
  const encoder = new TextEncoder();
  const [digestA, digestB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const viewA = new Uint8Array(digestA);
  const viewB = new Uint8Array(digestB);
  let diff = 0;
  for (let i = 0; i < viewA.length; i += 1) {
    diff |= (viewA[i] ?? 0) ^ (viewB[i] ?? 0);
  }
  // トークン自体が空文字列の場合は常に不一致とする (空トークンでの認証を防ぐ)。
  return diff === 0 && a.length > 0 && b.length > 0;
};

const HOST_WS_AUDIENCE = "host-ws";
const WS_TICKET_TTL_SECONDS = 30;

/** `Authorization: Bearer <HOST_TOKEN>` が有効かどうか。ホスト認証はこの関数を通す。 */
export const isHostAuthorized = async (request: Request, hostToken: string): Promise<boolean> => {
  const header = request.headers.get("Authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
  return timingSafeEqual(token, hostToken);
};

/**
 * WebSocket 接続用の短命チケット (署名付き JWT、`aud: "host-ws"`、30 秒) を発行する。
 * `ttlSeconds` はテストで期限切れを作るときだけ負の値を渡す。
 */
export const issueWsTicket = async (
  secret: string,
  ttlSeconds: number = WS_TICKET_TTL_SECONDS,
): Promise<string> =>
  new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(HOST_WS_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(new Date(Date.now() + ttlSeconds * 1000))
    .sign(new TextEncoder().encode(secret));

/** チケットの署名、期限、`aud` を検証する。 */
export const verifyWsTicket = async (ticket: string, secret: string): Promise<boolean> => {
  if (!ticket) return false;
  try {
    await jwtVerify(ticket, new TextEncoder().encode(secret), {
      algorithms: ["HS256"],
      audience: HOST_WS_AUDIENCE,
    });
    return true;
  } catch {
    return false;
  }
};
