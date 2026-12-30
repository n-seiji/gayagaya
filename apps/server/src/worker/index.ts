import { completeGoogleSignIn, getServerConfig, startGoogleSignIn } from "./googleRoutes";
import { GOOGLE_CALLBACK_PATH } from "./googleConfig";
import { connectHostSocket, issueHostTicket } from "./hostRoutes";
import { allowSocket, errorResponse, isLimitError, roomNotFound } from "./http";
import { Limiter } from "./limiter";
import { Room } from "./room";
import {
  connectParticipantSocket,
  createRoom,
  getMe,
  getRoomInfo,
  isRoomId,
  joinRoom,
  leaveRoom,
  postComment,
} from "./roomRoutes";

export { Limiter, Room };

const ROOM_API_PATH = /^\/api\/rooms\/([^/]+)(\/.*)?$/;
const ROOM_PAGE_PATH = /^\/r\/[^/]+\/?$/;

type RoomHandler = (request: Request, env: Env, roomId: string) => Promise<Response>;

/** `<メソッド> <ルーム ID より後のパス>` で引く。 */
const ROOM_ROUTES: Readonly<Record<string, RoomHandler>> = {
  "GET ": (_request, env, roomId) => getRoomInfo(env, roomId),
  "POST /join": joinRoom,
  "GET /me": getMe,
  "POST /leave": leaveRoom,
  "GET /participant/ws": connectParticipantSocket,
  "POST /comments": postComment,
  "GET /auth/google": startGoogleSignIn,
  "POST /host/ws-ticket": issueHostTicket,
  "GET /host/ws": connectHostSocket,
};

const routeRoomApi = (request: Request, env: Env, match: RegExpMatchArray): Promise<Response> => {
  const [, roomId = "", suffix = ""] = match;
  if (!isRoomId(roomId)) return Promise.resolve(roomNotFound());
  const handler = ROOM_ROUTES[`${request.method} ${suffix}`];
  return handler
    ? handler(request, env, roomId)
    : Promise.resolve(errorResponse(404, "Not found."));
};

/**
 * どのルーム ID でも同じ HTML を返す。ルームがあるかどうかはページが API に聞く。
 * Safari 15 までは CSP の 'self' が同じホストの wss: に当たらず WebSocket が止まるので、ホストを名指しで足す。
 */
const serveRoomPage = async (request: Request, env: Env): Promise<Response> => {
  const url = new URL("/", request.url);
  const page = await env.ASSETS.fetch(new Request(url, request));
  return allowSocket(page, url.host);
};

const handleFetch = async (request: Request, env: Env): Promise<Response> => {
  const { pathname } = new URL(request.url);
  try {
    if (pathname === "/api/rooms" && request.method === "POST")
      return await createRoom(request, env);
    if (pathname === "/api/config" && request.method === "GET") return getServerConfig(env);
    if (pathname === GOOGLE_CALLBACK_PATH && request.method === "GET") {
      return await completeGoogleSignIn(request, env);
    }
    const roomApi = ROOM_API_PATH.exec(pathname);
    if (roomApi) return await routeRoomApi(request, env, roomApi);
    if (ROOM_PAGE_PATH.test(pathname) && request.method === "GET") {
      return await serveRoomPage(request, env);
    }
    return errorResponse(404, "Not found.");
  } catch (error) {
    console.error(error);
    return isLimitError(error)
      ? errorResponse(503, "Today's limit has been reached. Try again tomorrow.", "service-busy")
      : errorResponse(500, "Something went wrong on the server. Try again.");
  }
};

export default { fetch: handleFetch } satisfies ExportedHandler<Env>;
