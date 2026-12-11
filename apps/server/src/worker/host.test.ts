import { SELF, env } from "cloudflare:test";
import type { SealedComment } from "@gayagaya/shared";
import { describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import {
  ORIGIN,
  connectHostWs,
  createRoom,
  getTicket,
  joinRoom,
  openHostSocket,
  postedComment,
  snapshotComments,
} from "./test-helpers";

/** 署名は正しいが、期限が過去のチケット (本番の発行関数には期限の引数を持たせない)。 */
const issueExpiredTicket = (secret: string, roomId: string): Promise<string> =>
  new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setAudience("host-ws")
    .setSubject(roomId)
    .setIssuedAt(Math.floor(Date.now() / 1000) - 120)
    .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
    .sign(new TextEncoder().encode(secret));

const requestTicket = (roomId: string, authorization?: string): Promise<Response> =>
  SELF.fetch(`${ORIGIN}/api/rooms/${roomId}/host/ws-ticket`, {
    method: "POST",
    ...(authorization === undefined ? {} : { headers: { Authorization: authorization } }),
  });

describe("ホスト認証", () => {
  it("正しい hostKey ならチケットを返し、無い・違う hostKey は 401", async () => {
    const room = await createRoom();
    expect((await requestTicket(room.roomId, `Bearer ${room.hostKey}`)).status).toBe(200);
    expect((await requestTicket(room.roomId)).status).toBe(401);
    expect((await requestTicket(room.roomId, "Bearer wrong-key")).status).toBe(401);
  });

  it("別のルームの hostKey は 401", async () => {
    const [a, b] = [await createRoom(), await createRoom()];
    expect((await requestTicket(a.roomId, `Bearer ${b.hostKey}`)).status).toBe(401);
  });

  it("ルーム A のチケットではルーム B の WebSocket に入れない", async () => {
    const [a, b] = [await createRoom(), await createRoom()];
    const ticket = await getTicket(a.roomId, a.hostKey);
    expect((await openHostSocket(b.roomId, ticket)).status).toBe(401);
  });

  it("チケット無し、期限切れ、でたらめなチケットは 401", async () => {
    const room = await createRoom();
    expect((await openHostSocket(room.roomId, "")).status).toBe(401);
    expect((await openHostSocket(room.roomId, "garbage")).status).toBe(401);
    const expired = await issueExpiredTicket(env.SESSION_SECRET, room.roomId);
    expect((await openHostSocket(room.roomId, expired)).status).toBe(401);
  });
});

describe("コメントの預かりと ack", () => {
  it("後から接続したホストは、預かったコメントを古い順に snapshot で受け取る", async () => {
    const room = await createRoom();
    const first = await postedComment(await joinRoom(room.roomId), { text: "1番目" });
    const second = await postedComment(await joinRoom(room.roomId), { text: "2番目" });
    expect(await snapshotComments(room)).toEqual([first, second]);
  });

  it("ack した seq 以下は、次の接続の snapshot に出ない", async () => {
    const room = await createRoom();
    const comments: SealedComment[] = [];
    for (const text of ["1", "2", "3"]) {
      comments.push(await postedComment(await joinRoom(room.roomId), { text }));
    }
    const host = await connectHostWs(room);
    await host.waitForCount(1);
    host.ws.send(JSON.stringify({ type: "ack", seq: comments[1]?.seq }));

    await vi.waitFor(async () => {
      expect(await snapshotComments(room)).toEqual([comments[2]]);
    });
    host.ws.close();
  });

  it("ack より後に届いたコメントは消えない", async () => {
    const room = await createRoom();
    const first = await postedComment(await joinRoom(room.roomId));
    const host = await connectHostWs(room);
    await host.waitForCount(1);
    host.ws.send(JSON.stringify({ type: "ack", seq: first.seq }));
    const second = await postedComment(await joinRoom(room.roomId));
    await vi.waitFor(async () => {
      expect(await snapshotComments(room)).toEqual([second]);
    });
    host.ws.close();
  });

  it("同じ clientId の再送は、預かり中なら同じコメントを返し、二重にならない", async () => {
    const room = await createRoom();
    const session = await joinRoom(room.roomId);
    const clientId = crypto.randomUUID();
    const first = await postedComment(session, { clientId });
    const again = await postedComment(session, { clientId });
    expect(again).toEqual(first);
    expect(await snapshotComments(room)).toHaveLength(1);
  });

  it("再送は comment を配信し直さない", async () => {
    const room = await createRoom();
    const host = await connectHostWs(room);
    await host.waitForCount(1);
    const session = await joinRoom(room.roomId);
    const clientId = crypto.randomUUID();
    await postedComment(session, { clientId });
    await postedComment(session, { clientId });
    await host.waitForCount(2);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(host.events).toHaveLength(2);
    host.ws.close();
  });

  it("ack の形が正しくないメッセージで接続を閉じ、ルームは壊れない", async () => {
    const room = await createRoom();
    const comment = await postedComment(await joinRoom(room.roomId));
    const host = await connectHostWs(room);
    await host.waitForCount(1);
    host.ws.send("not json");
    await vi.waitFor(() => expect(host.isClosed()).toBe(true));
    expect(await snapshotComments(room)).toEqual([comment]);
  });
});
