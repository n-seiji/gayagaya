import { SELF } from "cloudflare:test";
import {
  createCommentResponseSchema,
  meResponseSchema,
  roomCreatedSchema,
  serverEventSchema,
  wsTicketResponseSchema,
  type Comment,
  type MeResponse,
  type RoomCreated,
  type ServerEvent,
} from "@gayagaya/shared";
import * as v from "valibot";
import { expect } from "vitest";

export const ORIGIN = "http://example.com";
/** 形式は正しいが、作られていないルームの ID。 */
export const UNKNOWN_ROOM_ID = "unknown-room-id-0000000";

export const createRoom = async (): Promise<RoomCreated> => {
  const res = await SELF.fetch(`${ORIGIN}/api/rooms`, { method: "POST" });
  expect(res.status).toBe(201);
  return v.parse(roomCreatedSchema, await res.json());
};

/** `Set-Cookie` から、次のリクエストの `Cookie` ヘッダーに載せる `name=value` を取り出す。 */
export const cookieFrom = (res: Response): string => {
  const header = res.headers.get("Set-Cookie");
  if (!header) throw new Error("Set-Cookie がありません");
  return header.split(";")[0] ?? "";
};

export type Joined = Readonly<{ roomId: string; cookie: string; me: MeResponse }>;

export const joinRoom = async (roomId: string, nickname = "たろう"): Promise<Joined> => {
  const res = await SELF.fetch(`${ORIGIN}/api/rooms/${roomId}/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({ nickname }),
  });
  expect(res.status).toBe(200);
  return { roomId, cookie: cookieFrom(res), me: v.parse(meResponseSchema, await res.json()) };
};

export const postJson = (
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> =>
  SELF.fetch(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  });

export const postComment = (
  session: Joined,
  overrides: Record<string, unknown> = {},
): Promise<Response> =>
  postJson(
    `/api/rooms/${session.roomId}/comments`,
    { body: "こんにちは", direction: "rtl", clientId: crypto.randomUUID(), ...overrides },
    { Cookie: session.cookie },
  );

export const postedComment = async (
  session: Joined,
  overrides: Record<string, unknown> = {},
): Promise<Comment> => {
  const res = await postComment(session, overrides);
  expect(res.status).toBe(201);
  return v.parse(createCommentResponseSchema, await res.json()).comment;
};

export const postReaction = (session: Joined, counts: Record<string, unknown>): Promise<Response> =>
  postJson(`/api/rooms/${session.roomId}/reactions`, { counts }, { Cookie: session.cookie });

export const getTicket = async (roomId: string, hostKey: string): Promise<string> => {
  const res = await SELF.fetch(`${ORIGIN}/api/rooms/${roomId}/host/ws-ticket`, {
    method: "POST",
    headers: { Authorization: `Bearer ${hostKey}` },
  });
  expect(res.status).toBe(200);
  return v.parse(wsTicketResponseSchema, await res.json()).ticket;
};

export const openHostSocket = (roomId: string, ticket: string): Promise<Response> =>
  SELF.fetch(`${ORIGIN}/api/rooms/${roomId}/host/ws?ticket=${encodeURIComponent(ticket)}`, {
    headers: { Upgrade: "websocket" },
  });

export const connectHostWs = async (room: RoomCreated) => {
  const res = await openHostSocket(room.roomId, await getTicket(room.roomId, room.hostKey));
  expect(res.status).toBe(101);
  const ws = res.webSocket;
  if (!ws) throw new Error("WebSocket upgrade did not return a webSocket");
  ws.accept();
  const events: ServerEvent[] = [];
  let closed = false;
  ws.addEventListener("message", (event) => {
    events.push(v.parse(serverEventSchema, JSON.parse(event.data as string)));
  });
  ws.addEventListener("close", () => {
    closed = true;
  });
  const waitForCount = async (count: number): Promise<void> => {
    for (let i = 0; i < 200; i += 1) {
      if (events.length >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`expected ${count} events, got ${events.length}`);
  };
  return { ws, events, waitForCount, isClosed: () => closed };
};

/** 新しく接続して、最初の snapshot に載っているコメントを返す。 */
export const snapshotComments = async (room: RoomCreated): Promise<readonly Comment[]> => {
  const host = await connectHostWs(room);
  await host.waitForCount(1);
  host.ws.close();
  const first = host.events[0];
  if (!first || first.type !== "snapshot") throw new Error("snapshot が届かなかった");
  return first.comments;
};
