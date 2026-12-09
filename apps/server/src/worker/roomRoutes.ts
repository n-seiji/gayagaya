import {
  createCommentRequestSchema,
  createReactionRequestSchema,
  joinRequestSchema,
  roomIdSchema,
  type MeResponse,
  type RoomCreated,
  type RoomInfo,
  type SessionUser,
} from "@gayagaya/shared";
import * as v from "valibot";
import {
  errorResponse,
  jsonResponse,
  parseJsonBody,
  rejectForeignOrigin,
  roomNotFound,
} from "./http";
import { clearSessionCookie, createSessionCookie, getSession, type Session } from "./session";
import { randomBase64Url, sha256Hex } from "./tokens";

const ROOM_ID_BYTES = 16;
const HOST_KEY_BYTES = 32;

type RoomStub = DurableObjectStub<import("./room").Room>;

export const roomStub = (env: Env, roomId: string): RoomStub => env.ROOM.getByName(roomId);

/** URL のルーム ID の形式を確かめる。形式が違えば、存在しないルームと同じ扱いにする。 */
export const isRoomId = (value: string): boolean => v.is(roomIdSchema, value);

/** 存在して期限内のルームなら、その期限を返す。無ければ 404 の Response。 */
export const requireRoom = async (
  env: Env,
  roomId: string,
): Promise<Readonly<{ expiresAt: number }> | Response> =>
  (await roomStub(env, roomId).getInfo()) ?? roomNotFound();

/** セッションを確かめる。無ければ、ルームが無いなら 404、あるなら 401 の Response。 */
const authenticate = async (
  request: Request,
  env: Env,
  roomId: string,
): Promise<Session | Response> => {
  const session = await getSession(request, roomId, env.SESSION_SECRET);
  if (session) return session;
  const room = await requireRoom(env, roomId);
  return room instanceof Response ? room : errorResponse(401, "ルームへの参加が必要です");
};

export const createRoom = async (request: Request, env: Env): Promise<Response> => {
  const roomId = randomBase64Url(ROOM_ID_BYTES);
  const hostKey = randomBase64Url(HOST_KEY_BYTES);
  const expiresAt = await roomStub(env, roomId).create(await sha256Hex(hostKey));
  const body: RoomCreated = {
    roomId,
    hostKey,
    joinUrl: `${new URL(request.url).origin}/r/${roomId}`,
    expiresAt,
  };
  // ホストキーはこの応答でしか渡さない。どこにも残さないよう、キャッシュも禁じる。
  const response = jsonResponse(body, 201);
  response.headers.set("Cache-Control", "no-store");
  return response;
};

export const getRoomInfo = async (env: Env, roomId: string): Promise<Response> => {
  const room = await requireRoom(env, roomId);
  if (room instanceof Response) return room;
  const body: RoomInfo = { roomId, expiresAt: room.expiresAt };
  return jsonResponse(body);
};

export const joinRoom = async (request: Request, env: Env, roomId: string): Promise<Response> => {
  const foreign = rejectForeignOrigin(request);
  if (foreign) return foreign;
  const room = await requireRoom(env, roomId);
  if (room instanceof Response) return room;
  const parsed = await parseJsonBody(request, joinRequestSchema);
  if (!parsed.ok) return parsed.response;

  const user: SessionUser = { id: crypto.randomUUID(), name: parsed.value.nickname };
  const cookie = await createSessionCookie({ roomId, user }, room.expiresAt, env.SESSION_SECRET);
  const body: MeResponse = { user, expiresAt: room.expiresAt };
  const response = jsonResponse(body);
  response.headers.append("Set-Cookie", cookie);
  return response;
};

export const getMe = async (request: Request, env: Env, roomId: string): Promise<Response> => {
  const room = await requireRoom(env, roomId);
  if (room instanceof Response) return room;
  const session = await getSession(request, roomId, env.SESSION_SECRET);
  if (!session) return errorResponse(401, "ルームへの参加が必要です");
  const body: MeResponse = { user: session.user, expiresAt: room.expiresAt };
  return jsonResponse(body);
};

export const leaveRoom = async (request: Request, env: Env, roomId: string): Promise<Response> => {
  const foreign = rejectForeignOrigin(request);
  if (foreign) return foreign;
  const room = await requireRoom(env, roomId);
  if (room instanceof Response) return room;
  const response = new Response(null, { status: 204 });
  response.headers.append("Set-Cookie", clearSessionCookie(roomId));
  return response;
};

export const postComment = async (
  request: Request,
  env: Env,
  roomId: string,
): Promise<Response> => {
  const session = await authenticate(request, env, roomId);
  if (session instanceof Response) return session;
  const foreign = rejectForeignOrigin(request);
  if (foreign) return foreign;
  // flowSpeed もここで検証され、省略時は normal が補われる。
  const parsed = await parseJsonBody(request, createCommentRequestSchema);
  if (!parsed.ok) return parsed.response;

  const posted = await roomStub(env, roomId).postComment(session.user, parsed.value);
  if (posted.ok) return jsonResponse({ comment: posted.comment }, 201);
  return posted.reason === "not_found"
    ? roomNotFound()
    : errorResponse(429, "投稿の間隔が短すぎます");
};

export const postReactions = async (
  request: Request,
  env: Env,
  roomId: string,
): Promise<Response> => {
  const session = await authenticate(request, env, roomId);
  if (session instanceof Response) return session;
  const foreign = rejectForeignOrigin(request);
  if (foreign) return foreign;
  const parsed = await parseJsonBody(request, createReactionRequestSchema);
  if (!parsed.ok) return parsed.response;

  const posted = await roomStub(env, roomId).postReactions(session.user, parsed.value.counts);
  if (posted.ok) return new Response(null, { status: 204 });
  return posted.reason === "not_found"
    ? roomNotFound()
    : errorResponse(429, "リアクションの間隔が短すぎます");
};
