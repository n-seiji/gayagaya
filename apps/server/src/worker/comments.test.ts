import { env, runInDurableObject } from "cloudflare:test";
import { MAX_COMMENT_BODY_CHARS, MAX_REQUEST_BODY_BYTES } from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import {
  connectHostWs,
  createRoom,
  joinRoom,
  openForRoom,
  postComment,
  postJson,
  postReaction,
  postedComment,
  sealForRoom,
  snapshotComments,
} from "./test-helpers";

describe("POST /api/rooms/<roomId>/comments", () => {
  it("セッションが無ければ 401", async () => {
    const room = await createRoom();
    const res = await postJson(`/api/rooms/${room.roomId}/comments`, {
      body: await sealForRoom("x", room.roomId),
      clientId: crypto.randomUUID(),
    });
    expect(res.status).toBe(401);
  });

  it("201 で comment だけを返し、投稿者はセッションから決まる (本文の user は無視する)", async () => {
    const room = await createRoom();
    const session = await joinRoom(room.roomId, "はなこ");
    const res = await postComment(session, { user: { id: "evil", name: "なりすまし" } });
    expect(res.status).toBe(201);
    const data = (await res.json()) as { comment: { user: unknown; body: string } };
    expect(Object.keys(data)).toEqual(["comment"]);
    expect(data.comment.body).not.toContain("こんにちは");
    expect(await openForRoom(data.comment.body, room.roomId)).toEqual({
      ok: true,
      plaintext: "こんにちは",
    });
    expect(data.comment.user).toEqual(session.me.user);
  });

  it("封をしていない本文 (平文) は 400 で、どこにも預からない", async () => {
    const room = await createRoom();
    const session = await joinRoom(room.roomId);
    for (const body of ["こんにちは", "hello", "a".repeat(100)]) {
      expect((await postComment(session, { body })).status).toBe(400);
    }
    expect(await snapshotComments(room)).toEqual([]);
  });

  it("サーバーは封をした本文をそのまま預かって配信し、平文を保存しない", async () => {
    const room = await createRoom();
    const text = "ひみつのコメント🎉";
    const posted = await postedComment(await joinRoom(room.roomId), { text });
    const [delivered] = await snapshotComments(room);
    expect(delivered?.body).toBe(posted.body);
    expect(await openForRoom(posted.body, room.roomId)).toEqual({ ok: true, plaintext: text });
    const stored = await runInDurableObject(env.ROOM.getByName(room.roomId), (_instance, state) =>
      JSON.stringify(state.storage.sql.exec("SELECT * FROM comments").toArray()),
    );
    expect(stored).not.toContain(text);
  });

  it("seq はルームごとに増える", async () => {
    const room = await createRoom();
    const first = await postedComment(await joinRoom(room.roomId));
    const second = await postedComment(await joinRoom(room.roomId));
    expect(second.seq).toBeGreaterThan(first.seq);
  });

  it("向きの不正値は 400、スパチャ金額の不正値も 400", async () => {
    const room = await createRoom();
    const session = await joinRoom(room.roomId);
    expect((await postComment(session, { direction: "diagonal" })).status).toBe(400);
    expect((await postComment(session, { superchatAmount: 123 })).status).toBe(400);
  });

  it("上限の長さの本文 (4 バイトの絵文字 140 個) を封にした長さは通り、それより長い封は 400", async () => {
    const room = await createRoom();
    const session = await joinRoom(room.roomId);
    expect((await postComment(session, { text: "🎉".repeat(MAX_COMMENT_BODY_CHARS) })).status).toBe(
      201,
    );
    const body = await sealForRoom("🎉".repeat(MAX_COMMENT_BODY_CHARS), room.roomId);
    expect((await postComment(await joinRoom(room.roomId), { body: `${body}AAAA` })).status).toBe(
      400,
    );
  });

  it("スパチャの金額と速度が保存され、省略した速度は normal になる", async () => {
    const room = await createRoom();
    const slow = await postedComment(await joinRoom(room.roomId), {
      superchatAmount: 500,
      flowSpeed: "slow",
    });
    expect(slow.superchatAmount).toBe(500);
    expect(slow.flowSpeed).toBe("slow");
    const plain = await postedComment(await joinRoom(room.roomId));
    expect(plain.flowSpeed).toBe("normal");
  });

  it("同じユーザーの 1 秒以内の 2 件目は 429", async () => {
    const room = await createRoom();
    const session = await joinRoom(room.roomId);
    expect((await postComment(session)).status).toBe(201);
    expect((await postComment(session)).status).toBe(429);
  });

  it("別のユーザーなら間隔に関係なく投稿できる", async () => {
    const room = await createRoom();
    expect((await postComment(await joinRoom(room.roomId))).status).toBe(201);
    expect((await postComment(await joinRoom(room.roomId))).status).toBe(201);
  });

  it("Origin が違う POST は 403、4096 バイトを超える本文は 400", async () => {
    const room = await createRoom();
    const session = await joinRoom(room.roomId);
    const foreign = await postJson(
      `/api/rooms/${room.roomId}/comments`,
      {
        body: await sealForRoom("x", room.roomId),
        clientId: crypto.randomUUID(),
      },
      { Cookie: session.cookie, Origin: "http://evil.example.com" },
    );
    expect(foreign.status).toBe(403);
    const large = await postComment(session, { padding: "x".repeat(MAX_REQUEST_BODY_BYTES + 1) });
    expect(large.status).toBe(400);
  });

  it("ホストが接続中なら comment イベントがそのまま届く", async () => {
    const room = await createRoom();
    const host = await connectHostWs(room);
    await host.waitForCount(1);
    const comment = await postedComment(await joinRoom(room.roomId, "はなこ"));
    await host.waitForCount(2);
    expect(host.events[1]).toEqual({ type: "comment", comment });
    host.ws.close();
  });
});

describe("POST /api/rooms/<roomId>/reactions", () => {
  it("接続中のホストに reaction が届き、投稿者の情報は載らない", async () => {
    const room = await createRoom();
    const host = await connectHostWs(room);
    await host.waitForCount(1);
    const res = await postReaction(await joinRoom(room.roomId), { clap: 2, heart: 1 });
    expect(res.status).toBe(204);
    await host.waitForCount(2);
    expect(host.events[1]).toEqual({ type: "reaction", counts: { clap: 2, heart: 1 } });
    host.ws.close();
  });

  it("セッションが無ければ 401、Origin が違えば 403", async () => {
    const room = await createRoom();
    const anonymous = await postJson(`/api/rooms/${room.roomId}/reactions`, {
      counts: { clap: 1 },
    });
    expect(anonymous.status).toBe(401);
    const session = await joinRoom(room.roomId);
    const foreign = await postJson(
      `/api/rooms/${room.roomId}/reactions`,
      { counts: { clap: 1 } },
      { Cookie: session.cookie, Origin: "http://evil.example.com" },
    );
    expect(foreign.status).toBe(403);
  });

  it("一覧にない種類、空、合計 11 回は 400", async () => {
    const session = await joinRoom((await createRoom()).roomId);
    expect((await postReaction(session, { nope: 1 })).status).toBe(400);
    expect((await postReaction(session, {})).status).toBe(400);
    expect((await postReaction(session, { clap: 11 })).status).toBe(400);
  });

  it("同じユーザーの 1 秒以内の 2 リクエスト目は 429", async () => {
    const session = await joinRoom((await createRoom()).roomId);
    expect((await postReaction(session, { clap: 1 })).status).toBe(204);
    expect((await postReaction(session, { clap: 1 })).status).toBe(429);
  });

  it("リアクションは預かりキューに入らない", async () => {
    const room = await createRoom();
    expect((await postReaction(await joinRoom(room.roomId), { clap: 1 })).status).toBe(204);
    const host = await connectHostWs(room);
    await host.waitForCount(1);
    expect(host.events[0]).toEqual({ type: "snapshot", comments: [] });
    host.ws.close();
  });
});
