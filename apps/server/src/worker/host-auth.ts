import { SignJWT, jwtVerify } from "jose";

const HOST_WS_AUDIENCE = "host-ws";
const WS_TICKET_TTL_SECONDS = 30;
const BEARER_PREFIX = "Bearer ";

const signingKey = (secret: string): Uint8Array => new TextEncoder().encode(secret);

/** `Authorization: Bearer <hostKey>` から hostKey を取り出す。無ければ空文字列。 */
export const hostKeyFromRequest = (request: Request): string => {
  const header = request.headers.get("Authorization") ?? "";
  return header.startsWith(BEARER_PREFIX) ? header.slice(BEARER_PREFIX.length) : "";
};

/**
 * WebSocket 接続用の短命チケット (署名付き JWT、`aud: "host-ws"`、`sub` にルーム ID) を発行する。
 * `ttlSeconds` はテストで期限切れを作るときだけ負の値を渡す。
 */
export const issueWsTicket = async (
  secret: string,
  roomId: string,
  ttlSeconds: number = WS_TICKET_TTL_SECONDS,
): Promise<string> =>
  new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(HOST_WS_AUDIENCE)
    .setSubject(roomId)
    .setIssuedAt()
    .setExpirationTime(new Date(Date.now() + ttlSeconds * 1000))
    .sign(signingKey(secret));

/** チケットの署名、期限、`aud`、ルーム ID (`sub`) を検証する。 */
export const verifyWsTicket = async (
  ticket: string,
  secret: string,
  roomId: string,
): Promise<boolean> => {
  if (!ticket) return false;
  try {
    await jwtVerify(ticket, signingKey(secret), {
      algorithms: ["HS256"],
      audience: HOST_WS_AUDIENCE,
      subject: roomId,
    });
    return true;
  } catch {
    // 期限切れや改ざんは通常の拒否。呼び出し側が 401 にする。
    return false;
  }
};
