import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  meResponseSchema,
  type Comment,
  type MeResponse,
  type ServerEvent,
} from "@nico-dou/shared";
import * as v from "valibot";
import { issueWsTicket } from "./host-auth";
import { createSessionCookie, createSessionToken, type AuthUser } from "./session";

const TEST_SESSION_SECRET = "test-session-secret-for-worker-tests-only-0123456789";
const TEST_HOST_TOKEN = "test-host-token-for-worker-tests-only";
const ORIGIN = "http://example.com";

type CreateCommentResponse = { comment: Comment; superchatTotal: number };

const makeUser = (label: string): AuthUser => {
  const id = crypto.randomUUID();
  return {
    sub: `test-${label}-${id}`,
    email: `${label}-${id}@example.com`,
    name: `${label}ユーザー`,
  };
};

const sessionCookie = async (user: AuthUser): Promise<string> =>
  `__Host-session=${await createSessionToken(user, TEST_SESSION_SECRET)}`;

const postComment = async (
  user: AuthUser,
  overrides: Record<string, unknown> = {},
): Promise<Response> =>
  SELF.fetch(`${ORIGIN}/api/comments`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: await sessionCookie(user),
      Origin: ORIGIN,
    },
    body: JSON.stringify({
      body: "こんにちは",
      direction: "rtl",
      clientId: crypto.randomUUID(),
      ...overrides,
    }),
  });

const postReaction = async (user: AuthUser, counts: Record<string, unknown>): Promise<Response> =>
  SELF.fetch(`${ORIGIN}/api/reactions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: await sessionCookie(user),
      Origin: ORIGIN,
    },
    body: JSON.stringify({ counts }),
  });

const fetchMe = async (user: AuthUser): Promise<MeResponse> => {
  const res = await SELF.fetch(`${ORIGIN}/api/me`, {
    headers: { Cookie: await sessionCookie(user) },
  });
  expect(res.status).toBe(200);
  return v.parse(meResponseSchema, await res.json());
};

const getTicket = async (): Promise<string> => {
  const res = await SELF.fetch(`${ORIGIN}/api/host/ws-ticket`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TEST_HOST_TOKEN}` },
  });
  expect(res.status).toBe(200);
  const data = (await res.json()) as { ticket: string };
  return data.ticket;
};

const connectHostWs = async () => {
  const ticket = await getTicket();
  const res = await SELF.fetch(`${ORIGIN}/api/host/ws?ticket=${encodeURIComponent(ticket)}`, {
    headers: { Upgrade: "websocket" },
  });
  expect(res.status).toBe(101);
  const ws = res.webSocket;
  if (!ws) throw new Error("WebSocket upgrade did not return a webSocket");
  ws.accept();
  const events: ServerEvent[] = [];
  ws.addEventListener("message", (event) => {
    events.push(JSON.parse(event.data as string) as ServerEvent);
  });
  const waitForCount = async (count: number): Promise<void> => {
    for (let i = 0; i < 200; i += 1) {
      if (events.length >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`expected ${count} events, got ${events.length}`);
  };
  return { ws, events, waitForCount };
};

describe("POST /api/comments", () => {
  it("セッションが無ければ 401", async () => {
    const res = await SELF.fetch(`${ORIGIN}/api/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ body: "x", direction: "rtl", clientId: crypto.randomUUID() }),
    });
    expect(res.status).toBe(401);
  });

  it("有効な投稿は 201 で comment と superchatTotal を返し、/api/me でユーザー情報が読める", async () => {
    const user = makeUser("poster");
    const res = await postComment(user);
    expect(res.status).toBe(201);
    const data = (await res.json()) as CreateCommentResponse;
    expect(data.comment.body).toBe("こんにちは");
    expect(data.comment.direction).toBe("rtl");
    expect(data.comment.superchatAmount).toBeNull();
    expect(data.comment.user.id).toBe(user.sub);
    expect(data.comment.user.name).toBe(user.name);
    expect(data.superchatTotal).toBe(0);

    const meRes = await SELF.fetch(`${ORIGIN}/api/me`, {
      headers: { Cookie: await sessionCookie(user) },
    });
    expect(meRes.status).toBe(200);
    const me: MeResponse = v.parse(meResponseSchema, await meRes.json());
    expect(me.user).toEqual({ name: user.name, email: user.email, superchatTotal: 0 });
  });

  it("向きの不正値は 400", async () => {
    const res = await postComment(makeUser("direction"), { direction: "diagonal" });
    expect(res.status).toBe(400);
  });

  it("本文はコードポイント単位で数える (絵文字 140 個は 201、141 個は 400)", async () => {
    const ok = await postComment(makeUser("emoji-ok"), { body: "🎉".repeat(140) });
    expect(ok.status).toBe(201);
    const tooLong = await postComment(makeUser("emoji-ng"), { body: "🎉".repeat(141) });
    expect(tooLong.status).toBe(400);
  });

  it("同じ clientId の再送は同じコメントを返し、二重に保存されない", async () => {
    const user = makeUser("duplicate");
    const clientId = crypto.randomUUID();
    const first = await postComment(user, { clientId, body: "1回目" });
    const firstData = (await first.json()) as CreateCommentResponse;
    const second = await postComment(user, { clientId, body: "1回目" });
    expect(second.status).toBe(201);
    const secondData = (await second.json()) as CreateCommentResponse;
    expect(secondData.comment.id).toBe(firstData.comment.id);
    expect(secondData.comment.seq).toBe(firstData.comment.seq);

    const { ws, events, waitForCount } = await connectHostWs();
    await waitForCount(1);
    const snapshot = events[0];
    if (!snapshot || snapshot.type !== "snapshot") throw new Error("snapshot が届かなかった");
    expect(snapshot.comments.filter((c) => c.id === firstData.comment.id)).toHaveLength(1);
    ws.close();
  });

  it("同じユーザーの 1 秒以内の 2 件目は 429", async () => {
    const user = makeUser("interval");
    const first = await postComment(user, { body: "1件目" });
    expect(first.status).toBe(201);
    const second = await postComment(user, { body: "2件目" });
    expect(second.status).toBe(429);
  });

  it("Origin が違う POST は拒否する", async () => {
    const user = makeUser("origin");
    const res = await SELF.fetch(`${ORIGIN}/api/comments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: await sessionCookie(user),
        Origin: "http://evil.example.com",
      },
      body: JSON.stringify({ body: "x", direction: "rtl", clientId: crypto.randomUUID() }),
    });
    expect(res.status).toBe(403);
  });

  it("4096 バイトを超える本文は 400", async () => {
    const res = await postComment(makeUser("large"), { padding: "x".repeat(5000) });
    expect(res.status).toBe(400);
  });
});

describe("コメントの速度", () => {
  it("投稿した速度が 201 と WebSocket の comment に出る", async () => {
    const user = makeUser("flow-speed-post");
    const { ws, events, waitForCount } = await connectHostWs();
    await waitForCount(1);

    const res = await postComment(user, { body: "ゆっくり", flowSpeed: "slow" });
    expect(res.status).toBe(201);
    const data = (await res.json()) as CreateCommentResponse;
    expect(data.comment.flowSpeed).toBe("slow");

    await waitForCount(2);
    const commentEvent = events.find((event) => event.type === "comment");
    if (!commentEvent || commentEvent.type !== "comment") {
      throw new Error("comment イベントが届かなかった");
    }
    expect(commentEvent.comment.id).toBe(data.comment.id);
    expect(commentEvent.comment.flowSpeed).toBe("slow");
    ws.close();
  });

  it("snapshot のコメントにも投稿時の速度が残り、省略時は normal になる", async () => {
    const fast = await postComment(makeUser("flow-speed-fast"), {
      body: "はやい",
      flowSpeed: "fast",
    });
    expect(fast.status).toBe(201);
    const fastData = (await fast.json()) as CreateCommentResponse;
    const normal = await postComment(makeUser("flow-speed-default"), { body: "既定" });
    expect(normal.status).toBe(201);
    const normalData = (await normal.json()) as CreateCommentResponse;

    const { ws, events, waitForCount } = await connectHostWs();
    await waitForCount(1);
    const snapshot = events[0];
    if (!snapshot || snapshot.type !== "snapshot") throw new Error("snapshot が届かなかった");
    const fastComment = snapshot.comments.find((c) => c.id === fastData.comment.id);
    const normalComment = snapshot.comments.find((c) => c.id === normalData.comment.id);
    if (!fastComment || !normalComment) throw new Error("投稿したコメントが snapshot に無い");
    expect(fastComment.flowSpeed).toBe("fast");
    expect(normalComment.flowSpeed).toBe("normal");
    ws.close();
  });

  it("一覧外の速度は 400 で保存されない", async () => {
    const user = makeUser("flow-speed-invalid");
    for (const flowSpeed of ["very-fast", "", "SLOW", 1, null]) {
      const res = await postComment(user, { flowSpeed });
      expect(res.status).toBe(400);
    }
  });

  it("同じ clientId の再送では保存済みの速度が返る", async () => {
    const user = makeUser("flow-speed-duplicate");
    const clientId = crypto.randomUUID();
    const first = await postComment(user, { clientId, flowSpeed: "slow" });
    expect(first.status).toBe(201);
    const firstData = (await first.json()) as CreateCommentResponse;

    const second = await postComment(user, {
      clientId,
      body: "再送",
      flowSpeed: "fast",
    });
    expect(second.status).toBe(201);
    const secondData = (await second.json()) as CreateCommentResponse;
    expect(secondData.comment.id).toBe(firstData.comment.id);
    expect(secondData.comment.flowSpeed).toBe("slow");
  });
});

describe("スパチャ", () => {
  it("金額付き投稿で合計が金額ぶん増え、comment と user が配信される", async () => {
    const user = makeUser("superchat");
    const { ws, events, waitForCount } = await connectHostWs();
    await waitForCount(1);

    const res = await postComment(user, { body: "応援", superchatAmount: 500 });
    expect(res.status).toBe(201);
    const data = (await res.json()) as CreateCommentResponse;
    expect(data.comment.superchatAmount).toBe(500);
    expect(data.superchatTotal).toBe(500);
    expect((await fetchMe(user)).user.superchatTotal).toBe(500);

    await waitForCount(3);
    const commentEvent = events.find((event) => event.type === "comment");
    const userEvent = events.find((event) => event.type === "user");
    if (!commentEvent || commentEvent.type !== "comment") {
      throw new Error("comment イベントが届かなかった");
    }
    if (!userEvent || userEvent.type !== "user") {
      throw new Error("user イベントが届かなかった");
    }
    expect(commentEvent.comment.id).toBe(data.comment.id);
    expect(commentEvent.comment.superchatAmount).toBe(500);
    expect(userEvent.user.id).toBe(user.sub);
    expect(userEvent.user.superchatTotal).toBe(500);
    ws.close();
  });

  it("5段階すべての金額を受け付け、合計が金額ぶん増える", async () => {
    for (const amount of [100, 500, 1000, 5000, 10000]) {
      const user = makeUser(`superchat-${amount}`);
      const res = await postComment(user, { superchatAmount: amount });
      expect(res.status).toBe(201);
      const data = (await res.json()) as CreateCommentResponse;
      expect(data.comment.superchatAmount).toBe(amount);
      expect(data.superchatTotal).toBe(amount);
      expect((await fetchMe(user)).user.superchatTotal).toBe(amount);
    }
  });

  it("同じユーザーの複数回のスパチャで合計が累積し、snapshot にも残る", async () => {
    const user = makeUser("superchat-accumulate");
    const first = await postComment(user, { body: "1回目", superchatAmount: 500 });
    expect(first.status).toBe(201);
    const firstData = (await first.json()) as CreateCommentResponse;
    expect(firstData.superchatTotal).toBe(500);

    // 投稿間隔の制限 (1 秒) を空けてから 2 回目を投げる。
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const second = await postComment(user, { body: "2回目", superchatAmount: 1000 });
    expect(second.status).toBe(201);
    const secondData = (await second.json()) as CreateCommentResponse;
    expect(secondData.superchatTotal).toBe(1500);
    expect((await fetchMe(user)).user.superchatTotal).toBe(1500);

    const { ws, events, waitForCount } = await connectHostWs();
    await waitForCount(1);
    const snapshot = events[0];
    if (!snapshot || snapshot.type !== "snapshot") throw new Error("snapshot が届かなかった");
    const saved = snapshot.comments.find((c) => c.id === secondData.comment.id);
    expect(saved?.superchatAmount).toBe(1000);
    expect(snapshot.users.find((u) => u.id === user.sub)?.superchatTotal).toBe(1500);
    ws.close();
  });

  it("一覧にない金額は 400 で合計も増えない", async () => {
    const user = makeUser("superchat-invalid");
    for (const amount of [0, -100, 200, 9999, 150.5]) {
      const res = await postComment(user, { superchatAmount: amount });
      expect(res.status).toBe(400);
    }
    expect((await fetchMe(user)).user.superchatTotal).toBe(0);
  });

  it("同じ clientId の再送で合計が増えず、配信もしない", async () => {
    const user = makeUser("superchat-duplicate");
    const { ws, events, waitForCount } = await connectHostWs();
    await waitForCount(1);

    const clientId = crypto.randomUUID();
    const first = await postComment(user, { clientId, body: "応援", superchatAmount: 1000 });
    expect(first.status).toBe(201);
    const firstData = (await first.json()) as CreateCommentResponse;
    expect(firstData.superchatTotal).toBe(1000);
    await waitForCount(3);

    const resent = await postComment(user, { clientId, body: "応援", superchatAmount: 1000 });
    expect(resent.status).toBe(201);
    const resentData = (await resent.json()) as CreateCommentResponse;
    expect(resentData.comment.id).toBe(firstData.comment.id);
    expect(resentData.comment.superchatAmount).toBe(1000);
    expect(resentData.superchatTotal).toBe(1000);
    expect((await fetchMe(user)).user.superchatTotal).toBe(1000);

    const del = await SELF.fetch(`${ORIGIN}/api/host/comments/${firstData.comment.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${TEST_HOST_TOKEN}` },
    });
    expect(del.status).toBe(204);
    await waitForCount(4);
    // 再送で配信し直されていれば 4 件目は delete にならない。
    expect(events[3]?.type).toBe("delete");
    ws.close();
  });

  it("削除しても合計が減らない", async () => {
    const user = makeUser("superchat-delete");
    const res = await postComment(user, { body: "応援", superchatAmount: 5000 });
    expect(res.status).toBe(201);
    const data = (await res.json()) as CreateCommentResponse;
    expect(data.superchatTotal).toBe(5000);

    const del = await SELF.fetch(`${ORIGIN}/api/host/comments/${data.comment.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${TEST_HOST_TOKEN}` },
    });
    expect(del.status).toBe(204);
    expect((await fetchMe(user)).user.superchatTotal).toBe(5000);
  });

  it("金額無しの投稿では user を配信しない", async () => {
    const user = makeUser("superchat-plain");
    const { ws, events, waitForCount } = await connectHostWs();
    await waitForCount(1);

    const created = await postComment(user, { body: "通常コメント" });
    expect(created.status).toBe(201);
    const createdData = (await created.json()) as CreateCommentResponse;
    expect(createdData.comment.superchatAmount).toBeNull();
    await waitForCount(2);

    const del = await SELF.fetch(`${ORIGIN}/api/host/comments/${createdData.comment.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${TEST_HOST_TOKEN}` },
    });
    expect(del.status).toBe(204);
    await waitForCount(3);
    // 金額無しで user が配信されていれば 3 件目は delete にならない。
    expect(events[2]?.type).toBe("delete");
    ws.close();
  });
});

describe("POST /api/reactions", () => {
  it("送ると接続中の WebSocket に reaction が届き、投稿者の情報は載らない", async () => {
    const user = makeUser("reaction-poster");
    const { ws, events, waitForCount } = await connectHostWs();
    await waitForCount(1);

    const res = await postReaction(user, { clap: 3, heart: 1 });
    expect(res.status).toBe(204);

    await waitForCount(2);
    const reactionEvent = events[1];
    if (!reactionEvent || reactionEvent.type !== "reaction") {
      throw new Error("reaction イベントが届かなかった");
    }
    expect(reactionEvent.counts).toEqual({ clap: 3, heart: 1 });
    // 配信イベントに投稿者の情報は載せない (設計書 4.5)。
    expect(JSON.stringify(reactionEvent)).not.toContain(user.sub);
    expect(JSON.stringify(reactionEvent)).not.toContain(user.email);
    ws.close();
  });

  it("rocket を受け付けて接続中の WebSocket に配信する", async () => {
    const user = makeUser("reaction-rocket");
    const { ws, events, waitForCount } = await connectHostWs();
    await waitForCount(1);

    const res = await postReaction(user, { rocket: 2 });
    expect(res.status).toBe(204);

    await waitForCount(2);
    const reactionEvent = events[1];
    if (!reactionEvent || reactionEvent.type !== "reaction") {
      throw new Error("reaction イベントが届かなかった");
    }
    expect(reactionEvent.counts).toEqual({ rocket: 2 });
    ws.close();
  });

  it("セッションが無ければ 401", async () => {
    const res = await SELF.fetch(`${ORIGIN}/api/reactions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ counts: { clap: 1 } }),
    });
    expect(res.status).toBe(401);
  });

  it("Origin が違う POST は拒否する", async () => {
    const user = makeUser("reaction-origin");
    const res = await SELF.fetch(`${ORIGIN}/api/reactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: await sessionCookie(user),
        Origin: "http://evil.example.com",
      },
      body: JSON.stringify({ counts: { clap: 1 } }),
    });
    expect(res.status).toBe(403);
  });

  it("一覧にない種類は 400", async () => {
    const res = await postReaction(makeUser("reaction-unknown"), { unknownkind: 1 });
    expect(res.status).toBe(400);
  });

  it("空の counts は 400", async () => {
    const res = await postReaction(makeUser("reaction-empty"), {});
    expect(res.status).toBe(400);
  });

  it("回数が 1 以上の整数でないものは 400", async () => {
    const user = makeUser("reaction-invalid-count");
    for (const count of [0, -1, 1.5, "2"]) {
      const res = await postReaction(user, { clap: count });
      expect(res.status).toBe(400);
    }
  });

  it("合計 10 回までは受け付け、11 回以上は 400", async () => {
    const okRes = await postReaction(makeUser("reaction-ten"), { clap: 6, heart: 4 });
    expect(okRes.status).toBe(204);

    const user = makeUser("reaction-over");
    expect((await postReaction(user, { clap: 11 })).status).toBe(400);
    expect((await postReaction(user, { clap: 6, heart: 5 })).status).toBe(400);
  });

  it("同じユーザーの 1 秒以内の 2 リクエスト目は 429 で、間隔を空けると送れる", async () => {
    const user = makeUser("reaction-interval");
    expect((await postReaction(user, { clap: 1 })).status).toBe(204);
    expect((await postReaction(user, { clap: 1 })).status).toBe(429);

    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect((await postReaction(user, { clap: 1 })).status).toBe(204);
  });

  it("テーブルに行が増えない (コメントもユーザーも増えず、投稿者は snapshot に出ない)", async () => {
    const user = makeUser("reaction-only");
    const before = await connectHostWs();
    await before.waitForCount(1);
    const beforeSnapshot = before.events[0];
    if (!beforeSnapshot || beforeSnapshot.type !== "snapshot") {
      throw new Error("snapshot が届かなかった");
    }

    expect((await postReaction(user, { party: 2 })).status).toBe(204);

    const after = await connectHostWs();
    await after.waitForCount(1);
    const afterSnapshot = after.events[0];
    if (!afterSnapshot || afterSnapshot.type !== "snapshot") {
      throw new Error("snapshot が届かなかった");
    }
    expect(afterSnapshot.comments).toHaveLength(beforeSnapshot.comments.length);
    expect(afterSnapshot.users).toHaveLength(beforeSnapshot.users.length);
    expect(afterSnapshot.users.find((u) => u.id === user.sub)).toBeUndefined();
    before.ws.close();
    after.ws.close();
  });
});

describe("セッション", () => {
  it("cookie は __Host-session に HttpOnly、Secure、SameSite=Lax、Path=/ を付ける", async () => {
    const cookie = await createSessionCookie(makeUser("cookie"), TEST_SESSION_SECRET);
    expect(cookie).toContain("__Host-session=");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/");
  });

  it("期限切れのセッションは /api/me で 401", async () => {
    const user = makeUser("expired-session");
    const token = await createSessionToken(user, TEST_SESSION_SECRET, -10);
    const res = await SELF.fetch(`${ORIGIN}/api/me`, {
      headers: { Cookie: `__Host-session=${token}` },
    });
    expect(res.status).toBe(401);
  });
});

describe("ホスト認証", () => {
  it("トークン無しの ws-ticket は 401、正しいトークンではチケットが返る", async () => {
    const noToken = await SELF.fetch(`${ORIGIN}/api/host/ws-ticket`, { method: "POST" });
    expect(noToken.status).toBe(401);
    const wrong = await SELF.fetch(`${ORIGIN}/api/host/ws-ticket`, {
      method: "POST",
      headers: { Authorization: "Bearer wrong-token" },
    });
    expect(wrong.status).toBe(401);
    const ticket = await getTicket();
    expect(typeof ticket).toBe("string");
    expect(ticket.length).toBeGreaterThan(0);
  });

  it("チケット無しの WebSocket は 401", async () => {
    const res = await SELF.fetch(`${ORIGIN}/api/host/ws`, {
      headers: { Upgrade: "websocket" },
    });
    expect(res.status).toBe(401);
  });

  it("期限切れのチケットは 401", async () => {
    const ticket = await issueWsTicket(TEST_SESSION_SECRET, -10);
    const res = await SELF.fetch(`${ORIGIN}/api/host/ws?ticket=${encodeURIComponent(ticket)}`, {
      headers: { Upgrade: "websocket" },
    });
    expect(res.status).toBe(401);
  });

  it("トークン無しのコメント削除は 401", async () => {
    const res = await SELF.fetch(`${ORIGIN}/api/host/comments/${crypto.randomUUID()}`, {
      method: "DELETE",
    });
    expect(res.status).toBe(401);
  });
});

describe("WebSocket 配信", () => {
  it("接続直後に snapshot が届き、投稿で comment、削除で delete が届く", async () => {
    const user = makeUser("ws-poster");
    const { ws, events, waitForCount } = await connectHostWs();
    await waitForCount(1);
    expect(events[0]?.type).toBe("snapshot");

    const created = await postComment(user, { body: "配信テスト", direction: "ltr" });
    const createdData = (await created.json()) as CreateCommentResponse;
    await waitForCount(2);
    const commentEvent = events[1];
    if (!commentEvent || commentEvent.type !== "comment") {
      throw new Error("comment イベントが届かなかった");
    }
    expect(commentEvent.comment.id).toBe(createdData.comment.id);
    expect(commentEvent.comment.body).toBe("配信テスト");
    expect(commentEvent.comment.direction).toBe("ltr");
    expect(commentEvent.comment.user.id).toBe(user.sub);

    const del = await SELF.fetch(`${ORIGIN}/api/host/comments/${createdData.comment.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${TEST_HOST_TOKEN}` },
    });
    expect(del.status).toBe(204);
    await waitForCount(3);
    const deleteEvent = events[2];
    if (!deleteEvent || deleteEvent.type !== "delete") {
      throw new Error("delete イベントが届かなかった");
    }
    expect(deleteEvent.id).toBe(createdData.comment.id);
    ws.close();
  });

  it("同じ clientId の再送では comment を配信し直さない", async () => {
    const user = makeUser("ws-duplicate");
    const { ws, events, waitForCount } = await connectHostWs();
    await waitForCount(1);

    const clientId = crypto.randomUUID();
    const created = await postComment(user, { clientId, body: "一度だけ" });
    const createdData = (await created.json()) as CreateCommentResponse;
    await waitForCount(2);

    const resent = await postComment(user, { clientId, body: "一度だけ" });
    expect(resent.status).toBe(201);

    const del = await SELF.fetch(`${ORIGIN}/api/host/comments/${createdData.comment.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${TEST_HOST_TOKEN}` },
    });
    expect(del.status).toBe(204);
    await waitForCount(3);
    // 再送で comment が二重に配信されていれば 3 件目は delete にならない。
    expect(events[2]?.type).toBe("delete");
    ws.close();
  });
});
