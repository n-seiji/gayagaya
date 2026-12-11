import { errorResponse, jsonResponse, roomNotFound } from "./http";
import { hostKeyFromRequest, issueWsTicket, verifyWsTicket } from "./host-auth";
import { forwardSocket, requireRoom, roomStub } from "./roomRoutes";
import { sha256Hex } from "./tokens";

const UNAUTHORIZED_MESSAGE = "Authentication is required.";

/** ホストキーを確かめ、WebSocket 接続用の短命チケットを返す。 */
export const issueHostTicket = async (
  request: Request,
  env: Env,
  roomId: string,
): Promise<Response> => {
  const hostKeyHash = await sha256Hex(hostKeyFromRequest(request));
  const verdict = await roomStub(env, roomId).verifyHostKey(hostKeyHash);
  if (verdict === "not_found") return roomNotFound();
  if (verdict === "denied") return errorResponse(401, UNAUTHORIZED_MESSAGE);
  return jsonResponse({ ticket: await issueWsTicket(env.SESSION_SECRET, roomId) });
};

/** チケットを確かめてから、そのルームの Durable Object へ WebSocket のアップグレードを中継する。 */
export const connectHostSocket = async (
  request: Request,
  env: Env,
  roomId: string,
): Promise<Response> => {
  const room = await requireRoom(env, roomId);
  if (room instanceof Response) return room;
  const ticket = new URL(request.url).searchParams.get("ticket") ?? "";
  if (!(await verifyWsTicket(ticket, env.SESSION_SECRET, roomId))) {
    return errorResponse(401, UNAUTHORIZED_MESSAGE);
  }
  return forwardSocket(request, env, roomId, { role: "host" });
};
