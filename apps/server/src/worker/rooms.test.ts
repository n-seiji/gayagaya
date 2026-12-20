import { SELF, env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import {
  ROOM_NOT_FOUND_MESSAGE,
  ROOM_TTL_MS,
  meResponseSchema,
  roomInfoSchema,
} from "@gayagaya/shared";
import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import { CONFIG_KEY } from "./roomConfig";
import * as tokens from "./tokens";
import {
  IP_HEADER,
  ORIGIN,
  TEST_PUBLIC_KEY,
  UNKNOWN_ROOM_ID,
  connectHostWs,
  cookieFrom,
  createRoom,
  joinRoom,
  postComment,
  postJson,
  randomIp,
  requestRoomAt,
} from "./test-helpers";

const NOT_FOUND_MESSAGE = ROOM_NOT_FOUND_MESSAGE;

describe("POST /api/rooms", () => {
  it("ルームを作ると 201 で roomId・hostKey・joinUrl・expiresAt を返す", async () => {
    const before = Date.now();
    const room = await createRoom();
    expect(room.roomId.length).toBeGreaterThanOrEqual(16);
    expect(room.joinUrl).toBe(`${ORIGIN}/r/${room.roomId}`);
    expect(room.hostKey.length).toBeGreaterThanOrEqual(43);
    expect(room.expiresAt).toBeGreaterThanOrEqual(before + ROOM_TTL_MS);
    expect(room.expiresAt).toBeLessThanOrEqual(Date.now() + ROOM_TTL_MS);
  });

  it("毎回違う roomId と hostKey になる", async () => {
    const [a, b] = [await createRoom(), await createRoom()];
    expect(a.roomId).not.toBe(b.roomId);
    expect(a.hostKey).not.toBe(b.hostKey);
  });
});

describe("POST /api/rooms の公開鍵", () => {
  const createWith = (body: unknown): Promise<Response> =>
    SELF.fetch(`${ORIGIN}/api/rooms`, {
      method: "POST",
      headers: { "Content-Type": "application/json", [IP_HEADER]: randomIp() },
      body: JSON.stringify(body),
    });

  // 公開鍵を送らない旧版 (0.0.1) のアプリは、この文をそのまま操作窓に出す。
  it.each([
    ["本文が空", undefined],
    ["公開鍵が無い", { access: "nickname" }],
    ["公開鍵が文字列でない", { publicKey: 5 }],
    ["公開鍵が base64url でない", { publicKey: "not base64url!" }],
    ["公開鍵が 64 バイト", { publicKey: TEST_PUBLIC_KEY.slice(0, 86) }],
    ["公開鍵が圧縮形式 (先頭が 0x04 でない)", { publicKey: `A${TEST_PUBLIC_KEY.slice(1)}` }],
  ])("%s なら 400「The public key isn't valid.」で、ルームは作られない", async (_label, body) => {
    const res = await createWith(body);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("The public key isn't valid.");
  });

  it("渡した公開鍵を、ルーム情報から読み戻せる", async () => {
    const room = await createRoom();
    const res = await SELF.fetch(`${ORIGIN}/api/rooms/${room.roomId}`);
    expect(v.parse(roomInfoSchema, await res.json()).publicKey).toBe(TEST_PUBLIC_KEY);
  });

  it("公開鍵を持たない (この変更の前に作られた) ルームは、どの入口からも存在しないものとして扱う", async () => {
    const room = await createRoom();
    const joined = await joinRoom(room.roomId);
    await runInDurableObject(env.ROOM.getByName(room.roomId), (_instance, state) => {
      const { publicKey: _dropped, ...legacy } =
        state.storage.kv.get<Record<string, unknown>>(CONFIG_KEY) ?? {};
      state.storage.kv.put(CONFIG_KEY, legacy);
    });
    expect((await SELF.fetch(`${ORIGIN}/api/rooms/${room.roomId}`)).status).toBe(404);
    expect((await postJson(`/api/rooms/${room.roomId}/join`, { nickname: "a" })).status).toBe(404);
    expect((await postComment(joined)).status).toBe(404);
    const ticket = await SELF.fetch(`${ORIGIN}/api/rooms/${room.roomId}/host/ws-ticket`, {
      method: "POST",
      headers: { Authorization: `Bearer ${room.hostKey}` },
    });
    expect(ticket.status).toBe(404);
  });
});

describe("GET /api/rooms/<roomId>", () => {
  it("作ったルームの roomId と expiresAt を返す", async () => {
    const room = await createRoom();
    const res = await SELF.fetch(`${ORIGIN}/api/rooms/${room.roomId}`);
    expect(res.status).toBe(200);
    expect(v.parse(roomInfoSchema, await res.json())).toEqual({
      roomId: room.roomId,
      expiresAt: room.expiresAt,
      access: "nickname",
      publicKey: TEST_PUBLIC_KEY,
    });
  });
});

describe("参加", () => {
  it("ニックネームを trim して参加でき、me で同じユーザーが読める", async () => {
    const room = await createRoom();
    const joined = await joinRoom(room.roomId, "  はなこ  ");
    expect(joined.me.user.name).toBe("はなこ");
    expect(joined.me.expiresAt).toBe(room.expiresAt);

    const res = await SELF.fetch(`${ORIGIN}/api/rooms/${room.roomId}/me`, {
      headers: { Cookie: joined.cookie },
    });
    expect(res.status).toBe(200);
    expect(v.parse(meResponseSchema, await res.json())).toEqual(joined.me);
  });

  it("cookie はルームごとの名前で、HttpOnly・Secure・SameSite=Lax・Path=/ が付く", async () => {
    const room = await createRoom();
    const res = await postJson(`/api/rooms/${room.roomId}/join`, { nickname: "a" });
    const header = res.headers.get("Set-Cookie") ?? "";
    expect(header.startsWith(`__Host-gayagaya-${room.roomId}=`)).toBe(true);
    for (const attribute of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) {
      expect(header).toContain(attribute);
    }
  });

  it("参加し直すと別のユーザー ID になる", async () => {
    const room = await createRoom();
    const first = await joinRoom(room.roomId);
    const second = await joinRoom(room.roomId);
    expect(second.me.user.id).not.toBe(first.me.user.id);
  });

  it.each([
    ["空", ""],
    ["空白だけ", "   "],
    ["21 文字", "あ".repeat(21)],
    ["ゼロ幅スペースだけ", "\u200b"],
  ])("ニックネームが %s なら 400", async (_label, nickname) => {
    const room = await createRoom();
    const res = await postJson(`/api/rooms/${room.roomId}/join`, { nickname });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; code?: string };
    expect(body.error).toMatch(/characters/);
    expect(body.code).toBe("invalid-request");
  });

  it("JSON でない本文は 400、Origin が違えば 403", async () => {
    const room = await createRoom();
    const broken = await SELF.fetch(`${ORIGIN}/api/rooms/${room.roomId}/join`, {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: "{",
    });
    expect(broken.status).toBe(400);
    const foreign = await postJson(
      `/api/rooms/${room.roomId}/join`,
      { nickname: "a" },
      { Origin: "http://evil.example.com" },
    );
    expect(foreign.status).toBe(403);
  });
});

describe("セッションはルームごと", () => {
  it("ルーム A の cookie はルーム B の me で 401 (cookie が無いのと同じ)", async () => {
    const [a, b] = [await createRoom(), await createRoom()];
    const joined = await joinRoom(a.roomId);
    const res = await SELF.fetch(`${ORIGIN}/api/rooms/${b.roomId}/me`, {
      headers: { Cookie: joined.cookie },
    });
    expect(res.status).toBe(401);
  });

  it("ルーム A のトークンをルーム B の cookie 名に付け替えても 401", async () => {
    const [a, b] = [await createRoom(), await createRoom()];
    const token = (await joinRoom(a.roomId)).cookie.split("=")[1];
    const res = await SELF.fetch(`${ORIGIN}/api/rooms/${b.roomId}/me`, {
      headers: { Cookie: `__Host-gayagaya-${b.roomId}=${token}` },
    });
    expect(res.status).toBe(401);
  });

  it("退出すると cookie が消え、204 になる", async () => {
    const room = await createRoom();
    const joined = await joinRoom(room.roomId);
    const res = await postJson(`/api/rooms/${room.roomId}/leave`, {}, { Cookie: joined.cookie });
    expect(res.status).toBe(204);
    expect(res.headers.get("Set-Cookie")).toContain("Max-Age=0");
    expect(cookieFrom(res)).toBe(`__Host-gayagaya-${room.roomId}=`);
  });
});

describe("存在しないルーム", () => {
  const base = `/api/rooms/${UNKNOWN_ROOM_ID}`;
  const routes: readonly (readonly [string, string])[] = [
    ["GET", base],
    ["POST", `${base}/join`],
    ["GET", `${base}/me`],
    ["POST", `${base}/leave`],
    ["POST", `${base}/comments`],
    ["POST", `${base}/host/ws-ticket`],
    ["GET", `${base}/host/ws?ticket=x`],
    ["GET", `${base}/participant/ws`],
  ];

  it.each(routes)("%s %s は 404", async (method, path) => {
    const res = await SELF.fetch(`${ORIGIN}${path}`, {
      method,
      headers: {
        Origin: ORIGIN,
        Authorization: "Bearer x",
        "Content-Type": "application/json",
        ...(/\/ws(\?|$)/.test(path) ? { Upgrade: "websocket" } : {}),
      },
      ...(method === "POST" ? { body: JSON.stringify({ nickname: "a" }) } : {}),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string; code?: string };
    expect(body.error).toBe(NOT_FOUND_MESSAGE);
    expect(body.code).toBe("room-not-found");
    // 404 を返しただけでなく、作られていないルームの Durable Object に何も書いていないこと。
    const stored = await runInDurableObject(env.ROOM.getByName(UNKNOWN_ROOM_ID), (_i, state) => ({
      kv: [...state.storage.kv.list()].length,
      tables: state.storage.sql
        .exec("SELECT name FROM sqlite_master WHERE name NOT LIKE '_cf_%'")
        .toArray().length,
    }));
    expect(stored).toEqual({ kv: 0, tables: 0 });
  });

  it("形式が正しくない roomId も 404", async () => {
    const res = await SELF.fetch(`${ORIGIN}/api/rooms/short`);
    expect(res.status).toBe(404);
  });
});

describe("廃止した経路", () => {
  it("リアクションの HTTP の経路は無い (WebSocket だけ)", async () => {
    const session = await joinRoom((await createRoom()).roomId);
    const res = await postJson(
      `/api/rooms/${session.roomId}/reactions`,
      { counts: { clap: 1 } },
      { Cookie: session.cookie },
    );
    expect(res.status).toBe(404);
  });

  it.each([
    ["GET", "/api/me"],
    ["POST", "/api/comments"],
    ["POST", "/api/reactions"],
    ["POST", "/api/host/ws-ticket"],
    ["GET", "/auth/google/start"],
    ["POST", "/auth/logout"],
  ])("%s %s は 404", async (method, path) => {
    const res = await SELF.fetch(`${ORIGIN}${path}`, { method });
    expect(res.status).toBe(404);
  });
});

describe("ルームの寿命", () => {
  it("アラームが走るとルームは 404 になり、ストレージは空で、ホストの接続も閉じる", async () => {
    const room = await createRoom();
    const joined = await joinRoom(room.roomId);
    const host = await connectHostWs(room);
    await host.waitForCount(1);

    const stub = env.ROOM.getByName(room.roomId);
    expect(await runDurableObjectAlarm(stub)).toBe(true);

    const info = await SELF.fetch(`${ORIGIN}/api/rooms/${room.roomId}`);
    expect(info.status).toBe(404);
    const me = await SELF.fetch(`${ORIGIN}/api/rooms/${room.roomId}/me`, {
      headers: { Cookie: joined.cookie },
    });
    expect(me.status).toBe(404);

    const leftovers = await runInDurableObject(stub, (_instance, state) => ({
      kv: [...state.storage.kv.list()].length,
      tables: state.storage.sql
        .exec("SELECT name FROM sqlite_master WHERE name NOT LIKE '_cf_%'")
        .toArray().length,
    }));
    expect(leftovers).toEqual({ kv: 0, tables: 0 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(host.isClosed()).toBe(true);
  });

  it("アラームが遅れて期限を過ぎていても 404 を返す", async () => {
    const room = await createRoom();
    await runInDurableObject(env.ROOM.getByName(room.roomId), (_instance, state) => {
      const config = state.storage.kv.get<{ createdAt: number }>(CONFIG_KEY);
      state.storage.kv.put(CONFIG_KEY, { ...config, createdAt: Date.now() - ROOM_TTL_MS - 1 });
    });
    const res = await SELF.fetch(`${ORIGIN}/api/rooms/${room.roomId}`);
    expect(res.status).toBe(404);
  });
});

describe("Durable Object の上限エラー", () => {
  it("上限に達した失敗は 503 で「本日の上限に達しました」を返し、それ以外は 500", async () => {
    const spy = vi.spyOn(tokens, "randomBase64Url");
    try {
      spy.mockImplementationOnce(() => {
        throw new Error("Exceeded allowed rows written in Durable Objects free tier.");
      });
      const limited = await requestRoomAt(ORIGIN);
      expect(limited.status).toBe(503);
      expect(((await limited.json()) as { error: string }).error).toBe(
        "Today's limit has been reached. Try again tomorrow.",
      );

      spy.mockImplementationOnce(() => {
        throw new Error("boom");
      });
      const broken = await requestRoomAt(ORIGIN);
      expect(broken.status).toBe(500);
    } finally {
      spy.mockRestore();
    }
  });
});
