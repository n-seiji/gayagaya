import {
  ROOM_CREATION_LIMIT_MESSAGE,
  createCommentRequestSchema,
  createRoomRequestSchema,
  createReactionRequestSchema,
  joinRequestSchema,
  roomIdSchema,
  type CreateRoomRequest,
  type MeResponse,
  type MeSignedOutResponse,
  type RoomCreated,
  type RoomInfo,
  type SessionUser,
} from "@gayagaya/shared";
import * as v from "valibot";
import { clientIpKey } from "./clientIp";
import {
  errorResponse,
  jsonResponse,
  parseJsonBody,
  rejectForeignOrigin,
  rejectForeignOriginIfPresent,
  roomNotFound,
} from "./http";
import {
  GOOGLE_UNAVAILABLE_MESSAGE,
  SIGN_IN_REQUIRED_MESSAGE,
  googleCredentials,
} from "./googleConfig";
import { clearVerifiedCookie, hasVerifiedCookie } from "./googleFlow";
import { SOCKET_IDENTITY_HEADER, type SocketIdentity } from "./socketIdentity";
import { clearSessionCookie, createSessionCookie, getSession, type Session } from "./session";
import { randomBase64Url, sha256Hex } from "./tokens";

const ROOM_ID_BYTES = 16;
const HOST_KEY_BYTES = 32;

const USER_RATE_LIMITED_MESSAGE = "Too fast. Wait a second.";
const IP_POST_LIMITED_MESSAGE = "Too many posts from this network. Wait a few seconds.";
const IP_JOIN_LIMITED_MESSAGE = "Too many people joined from this network. Wait a minute.";

type RoomStub = DurableObjectStub<import("./room").Room>;
type LimiterStub = DurableObjectStub<import("./limiter").Limiter>;
type RoomInfoResult = import("./room").RoomInfoResult;

export const roomStub = (env: Env, roomId: string): RoomStub => env.ROOM.getByName(roomId);

/** URL のルーム ID の形式を確かめる。形式が違えば、存在しないルームと同じ扱いにする。 */
export const isRoomId = (value: string): boolean => v.is(roomIdSchema, value);

/**
 * WebSocket のアップグレードをルームの Durable Object へ中継する。素性のヘッダーはここで必ず上書きし、
 * 認証に使った cookie は中へ渡さない。
 */
export const forwardSocket = (
  request: Request,
  env: Env,
  roomId: string,
  identity: SocketIdentity,
): Promise<Response> => {
  const headers = new Headers(request.headers);
  headers.delete("Cookie");
  headers.set(SOCKET_IDENTITY_HEADER, JSON.stringify(identity));
  return roomStub(env, roomId).fetch(new Request(request, { headers }));
};

/** 存在して期限内のルームなら、その期限を返す。無ければ 404 の Response。 */
export const requireRoom = async (env: Env, roomId: string): Promise<RoomInfoResult | Response> =>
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
  return room instanceof Response ? room : errorResponse(401, "Join the room first.");
};

/** 作成の枠を取ってから作る。作れなかったら枠を返し、IP の上限を使い切らせない。 */
export const createRoom = async (request: Request, env: Env): Promise<Response> => {
  const foreign = rejectForeignOriginIfPresent(request);
  if (foreign) return foreign;
  // 公開鍵が無い・形が違う本文 (本文が空のときも) は、作成の枠を取る前に断る。
  const parsed = await parseJsonBody(request, createRoomRequestSchema, {});
  if (!parsed.ok) return parsed.response;
  if (parsed.value.access === "google" && googleCredentials(env) === null) {
    return errorResponse(400, GOOGLE_UNAVAILABLE_MESSAGE);
  }
  const options = parsed.value;
  const ipKey = await clientIpKey(request, env.SESSION_SECRET);
  // 鍵が無いのは localhost への要求 (ローカルの開発) だけ。IP の上限は掛けずに作る。
  if (ipKey === null) return createRoomRecord(request, env, options);
  const limiter = env.LIMITER.getByName(ipKey);
  const slot = await limiter.acquireRoomCreation();
  if (!slot.ok) return errorResponse(429, ROOM_CREATION_LIMIT_MESSAGE);
  try {
    return await createRoomRecord(request, env, options);
  } catch (error) {
    await releaseCreationSlot(limiter, slot.at);
    throw error;
  }
};

const releaseCreationSlot = async (limiter: LimiterStub, at: number): Promise<void> => {
  try {
    await limiter.releaseRoomCreation(at);
  } catch (releaseError) {
    // 返せなくても、本来のエラーを返す。枠は窓が過ぎれば空く。
    console.error("ルーム作成の枠を返せませんでした", releaseError);
  }
};

const createRoomRecord = async (
  request: Request,
  env: Env,
  options: CreateRoomRequest,
): Promise<Response> => {
  const roomId = randomBase64Url(ROOM_ID_BYTES);
  const hostKey = randomBase64Url(HOST_KEY_BYTES);
  const expiresAt = await roomStub(env, roomId).create(await sha256Hex(hostKey), options);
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
  const body: RoomInfo = {
    roomId,
    expiresAt: room.expiresAt,
    access: room.access,
    publicKey: room.publicKey,
  };
  return jsonResponse(body);
};

export const joinRoom = async (request: Request, env: Env, roomId: string): Promise<Response> => {
  const foreign = rejectForeignOrigin(request);
  if (foreign) return foreign;
  const ipKey = await clientIpKey(request, env.SESSION_SECRET);
  const admitted = await roomStub(env, roomId).admitJoin(ipKey);
  if (!admitted.ok) {
    return admitted.reason === "not_found"
      ? roomNotFound()
      : errorResponse(429, IP_JOIN_LIMITED_MESSAGE);
  }
  // Google のルームは、ログイン済みの印が無ければ入れない。ニックネームの検証より先に断る。
  const verified = admitted.access === "google";
  if (verified && !(await hasVerifiedCookie(request, roomId, env.SESSION_SECRET))) {
    return errorResponse(403, SIGN_IN_REQUIRED_MESSAGE);
  }
  const parsed = await parseJsonBody(request, joinRequestSchema);
  if (!parsed.ok) return parsed.response;

  const user: SessionUser = { id: crypto.randomUUID(), name: parsed.value.nickname };
  const cookie = await createSessionCookie(
    { roomId, user },
    admitted.expiresAt,
    env.SESSION_SECRET,
  );
  const body: MeResponse = { user, expiresAt: admitted.expiresAt };
  const response = jsonResponse(body);
  response.headers.append("Set-Cookie", cookie);
  // 参加したら確認済みの cookie を消させる。ただし使い切りではない: サーバーは記録を持たないので、cookie を捨てないクライアントは 10 分のあいだ何度でも参加できる (許容する。docs/design.md 5.4)。
  if (verified) response.headers.append("Set-Cookie", clearVerifiedCookie(roomId));
  return response;
};

export const getMe = async (request: Request, env: Env, roomId: string): Promise<Response> => {
  const room = await requireRoom(env, roomId);
  if (room instanceof Response) return room;
  const session = await getSession(request, roomId, env.SESSION_SECRET);
  if (!session) {
    // ページは、Google でログイン済みなら (あとはニックネームだけ) 参加画面にそのまま進む。
    const verified =
      room.access === "google" && (await hasVerifiedCookie(request, roomId, env.SESSION_SECRET));
    const body: MeSignedOutResponse = { error: "Join the room first.", verified };
    return jsonResponse(body, 401);
  }
  const body: MeResponse = { user: session.user, expiresAt: room.expiresAt };
  return jsonResponse(body);
};

export const leaveRoom = async (request: Request, env: Env, roomId: string): Promise<Response> => {
  const foreign = rejectForeignOrigin(request);
  if (foreign) return foreign;
  const room = await requireRoom(env, roomId);
  if (room instanceof Response) return room;
  // cookie が無効でも退出はできる。有効なら、その人の WebSocket も閉じる。
  const session = await getSession(request, roomId, env.SESSION_SECRET);
  if (session) await roomStub(env, roomId).closeParticipantSockets(session.user.id);
  const response = new Response(null, { status: 204 });
  response.headers.append("Set-Cookie", clearSessionCookie(roomId));
  return response;
};

/** 404 か 429 の応答。ユーザーの間隔と IP の予算では、文を変える。 */
const limitedResponse = (reason: "not_found" | "rate_limited" | "ip_rate_limited"): Response => {
  if (reason === "not_found") return roomNotFound();
  return errorResponse(
    429,
    reason === "rate_limited" ? USER_RATE_LIMITED_MESSAGE : IP_POST_LIMITED_MESSAGE,
  );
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

  const ipKey = await clientIpKey(request, env.SESSION_SECRET);
  const posted = await roomStub(env, roomId).postComment(session.user, parsed.value, ipKey);
  if (posted.ok) return jsonResponse({ comment: posted.comment }, 201);
  return limitedResponse(posted.reason);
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

  const ipKey = await clientIpKey(request, env.SESSION_SECRET);
  const posted = await roomStub(env, roomId).postReactions(
    session.user,
    parsed.value.counts,
    ipKey,
  );
  if (posted.ok) return new Response(null, { status: 204 });
  return limitedResponse(posted.reason);
};

/**
 * 参加者の WebSocket。cookie のセッションと Origin を確かめてから中継する。
 * Origin を必須にするのは、別のサイトのページが訪問者の cookie でこの接続を開く (cross-site WebSocket hijacking) のを防ぐため。
 * ブラウザは WebSocket の接続要求にも必ず Origin を付ける。
 */
export const connectParticipantSocket = async (
  request: Request,
  env: Env,
  roomId: string,
): Promise<Response> => {
  const session = await authenticate(request, env, roomId);
  if (session instanceof Response) return session;
  const foreign = rejectForeignOrigin(request);
  if (foreign) return foreign;
  if ((request.headers.get("Upgrade") ?? "").toLowerCase() !== "websocket") {
    return errorResponse(426, "Connect with a WebSocket.");
  }
  const ipKey = await clientIpKey(request, env.SESSION_SECRET);
  return forwardSocket(request, env, roomId, {
    role: "participant",
    userId: session.user.id,
    ipKey,
  });
};
