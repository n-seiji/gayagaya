import { SELF } from "cloudflare:test";
import {
  createCommentResponseSchema,
  meResponseSchema,
  encodeBase64Url,
  generateRoomKeyPair,
  importPrivateKey,
  open,
  roomCreatedSchema,
  seal,
  serverEventSchema,
  wsTicketResponseSchema,
  type MeResponse,
  type OpenResult,
  type RoomCreated,
  type SealedComment,
  type ServerEvent,
} from "@gayagaya/shared";
import * as v from "valibot";
import { expect } from "vitest";

export const ORIGIN = "http://example.com";
/** 形式は正しいが、作られていないルームの ID。 */
export const UNKNOWN_ROOM_ID = "unknown-room-id-0000000";

export const IP_HEADER = "CF-Connecting-IP";
const IP_RANDOM_BYTES = 3;

/**
 * テストごとに別の IP を作る (RFC 1918 の 10.x.y.z)。IP ごとの上限や記録は Durable Object に残るので、
 * 固定の IP を使い回すと、テストどうしが互いの上限を消費する。
 */
export const randomIp = (): string =>
  `10.${Array.from(crypto.getRandomValues(new Uint8Array(IP_RANDOM_BYTES))).join(".")}`;

/** ローカルの開発と同じホスト名。IP ごとの上限を掛けない。 */
export const LOCAL_ORIGIN = "http://localhost";

/** テストのホストアプリの鍵。ルームを作るたびに作り直すと遅いので、1 組を使い回す。 */
const hostKeys = await generateRoomKeyPair();
const hostPrivateKey = await importPrivateKey(hostKeys.privateKeyPkcs8);
export const TEST_PUBLIC_KEY = encodeBase64Url(hostKeys.publicKey);

/** 投稿ページと同じ封をする。 */
export const sealForRoom = (text: string, roomId: string): Promise<string> =>
  seal(text, hostKeys.publicKey, roomId);

/** ホストアプリと同じに封を開ける。 */
export const openForRoom = (sealed: string, roomId: string): Promise<OpenResult> =>
  open(sealed, hostPrivateKey, hostKeys.publicKey, roomId);

/** `POST /api/rooms` を、任意のオリジンとヘッダー (`CF-Connecting-IP`、`Origin` など) で送る。本文は公開鍵だけ。 */
export const requestRoomAt = (
  origin: string,
  headers: Record<string, string> = {},
): Promise<Response> =>
  SELF.fetch(`${origin}/api/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ publicKey: TEST_PUBLIC_KEY }),
  });

export const createRoom = async (ip: string = randomIp()): Promise<RoomCreated> => {
  const res = await requestRoomAt(ORIGIN, { [IP_HEADER]: ip });
  expect(res.status).toBe(201);
  return v.parse(roomCreatedSchema, await res.json());
};

/** `Set-Cookie` から、次のリクエストの `Cookie` ヘッダーに載せる `name=value` を取り出す。 */
export const cookieFrom = (res: Response): string => {
  const header = res.headers.get("Set-Cookie");
  if (!header) throw new Error("Set-Cookie がありません");
  return header.split(";")[0] ?? "";
};

/** `ip` は、この参加者が以降の投稿で名乗る IP。別の IP から投稿させるには `{ ...session, ip }` にする。 */
export type Joined = Readonly<{ roomId: string; cookie: string; me: MeResponse; ip: string }>;

export const joinRequest = (roomId: string, nickname: string, ip: string): Promise<Response> =>
  postJson(`/api/rooms/${roomId}/join`, { nickname }, { [IP_HEADER]: ip });

export const joinRoom = async (
  roomId: string,
  nickname = "たろう",
  ip: string = randomIp(),
): Promise<Joined> => {
  const res = await joinRequest(roomId, nickname, ip);
  expect(res.status).toBe(200);
  return { roomId, cookie: cookieFrom(res), me: v.parse(meResponseSchema, await res.json()), ip };
};

export const postJson = (
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
  origin: string = ORIGIN,
): Promise<Response> =>
  SELF.fetch(`${origin}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin, ...headers },
    body: JSON.stringify(body),
  });

/**
 * `text` を封をして `body` に入れて送る。`body` を渡したときは封をせずそのまま送る (形の検証を見るとき用)。
 * 本文以外の `overrides` はリクエストにそのまま足す。
 */
export const postComment = async (
  session: Joined,
  { text = "こんにちは", ...overrides }: Record<string, unknown> & { text?: string } = {},
): Promise<Response> =>
  postJson(
    `/api/rooms/${session.roomId}/comments`,
    {
      body: await sealForRoom(text, session.roomId),
      direction: "rtl",
      clientId: crypto.randomUUID(),
      ...overrides,
    },
    { Cookie: session.cookie, [IP_HEADER]: session.ip },
  );

export const postedComment = async (
  session: Joined,
  overrides: Record<string, unknown> & { text?: string } = {},
): Promise<SealedComment> => {
  const res = await postComment(session, overrides);
  expect(res.status).toBe(201);
  return v.parse(createCommentResponseSchema, await res.json()).comment;
};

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
  // 参加者の人数 (`participants`) は別に控える。コメントなどの件数を数える既存のテストが、人数の通知で数え違えないように。
  const events: ServerEvent[] = [];
  const participantCounts: number[] = [];
  // `quiz-open` への返事も別に控える (件数を数える既存のテストが、返事で数え違えないように)。
  const openResults: ServerEvent[] = [];
  // 届いた順の全部。返事と答えのどちらが先に届いたかを見るとき用。
  const sequence: ServerEvent[] = [];
  let closed = false;
  ws.addEventListener("message", (event) => {
    const parsed = v.parse(serverEventSchema, JSON.parse(event.data as string));
    sequence.push(parsed);
    if (parsed.type === "participants") participantCounts.push(parsed.count);
    else if (parsed.type === "quiz-open-result") openResults.push(parsed);
    else events.push(parsed);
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
  return {
    ws,
    events,
    participantCounts,
    openResults,
    sequence,
    waitForCount,
    isClosed: () => closed,
  };
};

/** 新しく接続して、最初の snapshot に載っているコメントを返す。 */
export const snapshotComments = async (room: RoomCreated): Promise<readonly SealedComment[]> => {
  const host = await connectHostWs(room);
  await host.waitForCount(1);
  host.ws.close();
  const first = host.events[0];
  if (!first || first.type !== "snapshot") throw new Error("snapshot が届かなかった");
  return first.comments;
};

const PARTICIPANT_WS_PATH = (roomId: string): string => `/api/rooms/${roomId}/participant/ws`;

/** 参加者の WebSocket を開く。既定は、ブラウザが付けるのと同じ Origin と cookie。`headers` で上書き・追加する。 */
export const openParticipantSocket = (
  session: Joined,
  headers: Record<string, string> = {},
): Promise<Response> =>
  SELF.fetch(`${ORIGIN}${PARTICIPANT_WS_PATH(session.roomId)}`, {
    headers: {
      Upgrade: "websocket",
      Origin: ORIGIN,
      Cookie: session.cookie,
      [IP_HEADER]: session.ip,
      ...headers,
    },
  });

/** 受け取った文字列と、閉じられたときの code を控える WebSocket。 */
export const trackSocket = (ws: WebSocket) => {
  const received: string[] = [];
  let closeCode: number | undefined;
  ws.addEventListener("message", (event) => {
    received.push(String(event.data));
  });
  ws.addEventListener("close", (event) => {
    closeCode = event.code;
  });
  return { ws, received, closeCode: () => closeCode };
};

export const connectParticipantWs = async (session: Joined) => {
  const res = await openParticipantSocket(session);
  expect(res.status).toBe(101);
  const ws = res.webSocket;
  if (!ws) throw new Error("WebSocket upgrade did not return a webSocket");
  ws.accept();
  return trackSocket(ws);
};

/** しばらく待って、何も届かなかったこと (届くはずのものが届く時間を与えたこと) を確かめるための待ち。 */
export const settle = (ms = 80): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
