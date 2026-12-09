import { connectHostSocket, issueHostTicket } from "./hostRoutes";
import { errorResponse, isLimitError, roomNotFound } from "./http";
import { Limiter } from "./limiter";
import { Room } from "./room";
import {
  createRoom,
  getMe,
  getRoomInfo,
  isRoomId,
  joinRoom,
  leaveRoom,
  postComment,
  postReactions,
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
  "POST /comments": postComment,
  "POST /reactions": postReactions,
  "POST /host/ws-ticket": issueHostTicket,
  "GET /host/ws": connectHostSocket,
};

const routeRoomApi = (request: Request, env: Env, match: RegExpMatchArray): Promise<Response> => {
  const [, roomId = "", suffix = ""] = match;
  if (!isRoomId(roomId)) return Promise.resolve(roomNotFound());
  const handler = ROOM_ROUTES[`${request.method} ${suffix}`];
  return handler
    ? handler(request, env, roomId)
    : Promise.resolve(errorResponse(404, "見つかりません"));
};

/** どのルーム ID でも同じ HTML を返す。ルームがあるかどうかはページが API に聞く。 */
const serveRoomPage = (request: Request, env: Env): Promise<Response> =>
  env.ASSETS.fetch(new Request(new URL("/", request.url), request));

const handleFetch = async (request: Request, env: Env): Promise<Response> => {
  const { pathname } = new URL(request.url);
  try {
    if (pathname === "/api/rooms" && request.method === "POST")
      return await createRoom(request, env);
    const roomApi = ROOM_API_PATH.exec(pathname);
    if (roomApi) return await routeRoomApi(request, env, roomApi);
    if (ROOM_PAGE_PATH.test(pathname) && request.method === "GET") {
      return await serveRoomPage(request, env);
    }
    return errorResponse(404, "見つかりません");
  } catch (error) {
    console.error(error);
    return isLimitError(error)
      ? errorResponse(503, "本日の上限に達しました")
      : errorResponse(500, "サーバーエラーが発生しました");
  }
};

export default { fetch: handleFetch } satisfies ExportedHandler<Env>;
