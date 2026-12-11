import { SELF, env, runInDurableObject } from "cloudflare:test";
import {
  MAX_PARTICIPANT_MESSAGE_CHARS,
  PARTICIPANT_CONNECTS_PER_IP_PER_MINUTE,
  PARTICIPANT_REJECTION_WINDOW_MS,
  PARTICIPANT_REJECTIONS_BEFORE_CLOSE,
  PARTICIPANT_SOCKET_REPLACED_CLOSE_CODE,
  REACTION_REQUESTS_PER_IP_PER_10S,
  ROOM_TTL_MS,
} from "@gayagaya/shared";
import { describe, expect, it, vi } from "vitest";
import { clientIpKey } from "./clientIp";
import type { Room } from "./room";
import { SOCKET_IDENTITY_HEADER } from "./socketIdentity";
import {
  IP_HEADER,
  ORIGIN,
  UNKNOWN_ROOM_ID,
  connectHostWs,
  connectParticipantWs,
  createRoom,
  joinRoom,
  openParticipantSocket,
  postJson,
  postedComment,
  randomIp,
  settle,
  trackSocket,
  snapshotComments,
} from "./test-helpers";

const WS_POLICY_VIOLATION = 1008;
const WS_GOING_AWAY = 1001;
const reactions = (counts: Record<string, number>): string =>
  JSON.stringify({ type: "reactions", counts });

describe("GET /api/rooms/<roomId>/participant/ws の入口", () => {
  it("cookie が無ければ 401", async () => {
    const room = await createRoom();
    const session = await joinRoom(room.roomId);
    expect((await openParticipantSocket(session, { Cookie: "" })).status).toBe(401);
  });

  it("Origin が無い、または自分のオリジンでなければ 403 (別のサイトのページから開かせない)", async () => {
    const session = await joinRoom((await createRoom()).roomId);
    const withoutOrigin = await SELF.fetch(`${ORIGIN}/api/rooms/${session.roomId}/participant/ws`, {
      headers: { Upgrade: "websocket", Cookie: session.cookie, [IP_HEADER]: session.ip },
    });
    expect(withoutOrigin.status).toBe(403);
    const foreign = await openParticipantSocket(session, { Origin: "http://evil.example.com" });
    expect(foreign.status).toBe(403);
  });

  it("存在しないルームは 404、WebSocket でない要求は 426", async () => {
    const unknown = await SELF.fetch(`${ORIGIN}/api/rooms/${UNKNOWN_ROOM_ID}/participant/ws`, {
      headers: { Upgrade: "websocket", Origin: ORIGIN },
    });
    expect(unknown.status).toBe(404);

    const session = await joinRoom((await createRoom()).roomId);
    const plain = await SELF.fetch(`${ORIGIN}/api/rooms/${session.roomId}/participant/ws`, {
      headers: { Origin: ORIGIN, Cookie: session.cookie },
    });
    expect(plain.status).toBe(426);
  });
});

describe("参加者の WebSocket が受け取るもの", () => {
  it("snapshot も、コメントも、他の人のリアクションも届かない", async () => {
    const room = await createRoom();
    const author = await joinRoom(room.roomId);
    await postedComment(author, { text: "預かり中" });
    const watcher = await connectParticipantWs(await joinRoom(room.roomId));
    const sender = await connectParticipantWs(await joinRoom(room.roomId));

    await postedComment(await joinRoom(room.roomId), { text: "接続後" });
    sender.ws.send(reactions({ clap: 1 }));
    await settle();

    expect(watcher.received).toEqual([]);
    expect(sender.received).toEqual([]);
    watcher.ws.close();
    sender.ws.close();
  });

  it("クライアントが host を名乗るヘッダーを付けても、参加者として扱われる", async () => {
    const room = await createRoom();
    const comment = await postedComment(await joinRoom(room.roomId), { text: "預かり中" });
    const res = await openParticipantSocket(await joinRoom(room.roomId), {
      [SOCKET_IDENTITY_HEADER]: JSON.stringify({ role: "host" }),
    });
    expect(res.status).toBe(101);
    if (!res.webSocket) throw new Error("no webSocket");
    res.webSocket.accept();
    const impostor = trackSocket(res.webSocket);

    // 参加者なら snapshot は届かず、コメントの配信も受けず、ack は何も消さずに 1008 で閉じられる。
    await postedComment(await joinRoom(room.roomId), { text: "接続後" });
    await settle();
    expect(impostor.received).toEqual([]);
    impostor.ws.send(JSON.stringify({ type: "ack", seq: comment.seq + 1 }));
    await vi.waitFor(() => expect(impostor.closeCode()).toBe(WS_POLICY_VIOLATION));
    expect(await snapshotComments(room)).toHaveLength(2);
  });
});

describe("参加者からのリアクション", () => {
  it("接続中のホストに同じ回数で届き、送った人の情報は載らない", async () => {
    const room = await createRoom();
    const host = await connectHostWs(room);
    await host.waitForCount(1);
    const guest = await connectParticipantWs(await joinRoom(room.roomId));

    guest.ws.send(reactions({ clap: 2, heart: 1 }));
    await host.waitForCount(2);

    expect(host.events[1]).toEqual({ type: "reaction", counts: { clap: 2, heart: 1 } });
    host.ws.close();
    guest.ws.close();
  });

  it("リアクションは預かりキューに入らない", async () => {
    const room = await createRoom();
    const guest = await connectParticipantWs(await joinRoom(room.roomId));
    guest.ws.send(reactions({ clap: 1 }));
    await settle();
    expect(await snapshotComments(room)).toEqual([]);
    guest.ws.close();
  });

  it("同じユーザーの続けて届いた 2 通目は、黙って捨てられ、接続は開いたまま", async () => {
    const room = await createRoom();
    const host = await connectHostWs(room);
    await host.waitForCount(1);
    const guest = await connectParticipantWs(await joinRoom(room.roomId));

    guest.ws.send(reactions({ clap: 1 }));
    guest.ws.send(reactions({ heart: 1 }));
    await host.waitForCount(2);
    await settle();

    expect(host.events).toEqual([
      { type: "snapshot", comments: [] },
      { type: "reaction", counts: { clap: 1 } },
    ]);
    expect(guest.received).toEqual([]);
    expect(guest.closeCode()).toBeUndefined();
    host.ws.close();
    guest.ws.close();
  });

  it("ページが 1 秒ごとに送るとき、±300 ミリ秒のずれがあっても全部ホストに届く", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const room = await createRoom();
      const host = await connectHostWs(room);
      await host.waitForCount(1);
      const guest = await connectParticipantWs(await joinRoom(room.roomId));

      guest.ws.send(reactions({ clap: 1 }));
      await host.waitForCount(2);
      let delivered = 2;
      for (const gapMs of [700, 1300, 800, 1200]) {
        vi.setSystemTime(Date.now() + gapMs);
        guest.ws.send(reactions({ clap: 1 }));
        delivered += 1;
        await host.waitForCount(delivered);
      }
      expect(host.events).toHaveLength(6);
      expect(guest.closeCode()).toBeUndefined();
      host.ws.close();
      guest.ws.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("100 ミリ秒しか空いていない 2 通目は捨てられ、最初の 1 通だけが届く", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const room = await createRoom();
      const host = await connectHostWs(room);
      await host.waitForCount(1);
      const guest = await connectParticipantWs(await joinRoom(room.roomId));

      guest.ws.send(reactions({ clap: 1 }));
      await host.waitForCount(2);
      vi.setSystemTime(Date.now() + 100);
      guest.ws.send(reactions({ heart: 1 }));
      await settle();

      expect(host.events).toEqual([
        { type: "snapshot", comments: [] },
        { type: "reaction", counts: { clap: 1 } },
      ]);
      host.ws.close();
      guest.ws.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("1 人の間隔の制限は、別のユーザーを止めない", async () => {
    const room = await createRoom();
    const host = await connectHostWs(room);
    await host.waitForCount(1);
    const [a, b] = [
      await connectParticipantWs(await joinRoom(room.roomId)),
      await connectParticipantWs(await joinRoom(room.roomId)),
    ];
    a.ws.send(reactions({ clap: 1 }));
    b.ws.send(reactions({ clap: 1 }));
    await host.waitForCount(3);
    host.ws.close();
    a.ws.close();
    b.ws.close();
  });
});

describe("参加者の WebSocket が閉じられる送信", () => {
  const closedAfterSending = async (payload: string | ArrayBuffer): Promise<number | undefined> => {
    const room = await createRoom();
    const guest = await connectParticipantWs(await joinRoom(room.roomId));
    guest.ws.send(payload);
    await vi.waitFor(() => expect(guest.closeCode()).toBeDefined());
    return guest.closeCode();
  };

  it.each([
    ["JSON でない", "not json"],
    ["知らない type", JSON.stringify({ type: "quiz" })],
    ["一覧にない種類", reactions({ nope: 1 })],
    ["合計 11 回", reactions({ clap: 11 })],
    ["空の counts", reactions({})],
    ["バイナリ", new Uint8Array([1, 2, 3]).buffer],
    [
      "大きすぎるメッセージ",
      JSON.stringify({
        type: "reactions",
        counts: { clap: 1 },
        pad: "x".repeat(MAX_PARTICIPANT_MESSAGE_CHARS),
      }),
    ],
  ])("%s は 1008 で閉じる", async (_label, payload) => {
    expect(await closedAfterSending(payload)).toBe(WS_POLICY_VIOLATION);
  });

  it("参加者が ack を送っても、何も消えず、1008 で閉じる", async () => {
    const room = await createRoom();
    const comment = await postedComment(await joinRoom(room.roomId), { text: "消えない" });
    const guest = await connectParticipantWs(await joinRoom(room.roomId));

    guest.ws.send(JSON.stringify({ type: "ack", seq: comment.seq }));
    await vi.waitFor(() => expect(guest.closeCode()).toBe(WS_POLICY_VIOLATION));

    expect(await snapshotComments(room)).toEqual([comment]);
  });
});

describe("連投する参加者の接続を閉じる", () => {
  /** 最初の 1 通は通り、残りはユーザーの間隔で断られる。 */
  const burst = (count: number): string[] =>
    Array.from({ length: count }, () => reactions({ clap: 1 }));

  it("ユーザーの間隔で断られ続けた接続は 1008 で閉じ、ホストには最初の 1 通だけが届く。別の参加者の接続は閉じない", async () => {
    const room = await createRoom();
    const host = await connectHostWs(room);
    await host.waitForCount(1);
    const flooder = await connectParticipantWs(await joinRoom(room.roomId));
    const bystander = await connectParticipantWs(await joinRoom(room.roomId));

    for (const message of burst(PARTICIPANT_REJECTIONS_BEFORE_CLOSE + 5)) flooder.ws.send(message);
    await vi.waitFor(() => expect(flooder.closeCode()).toBe(WS_POLICY_VIOLATION));
    await host.waitForCount(2);

    expect(host.events).toEqual([
      { type: "snapshot", comments: [] },
      { type: "reaction", counts: { clap: 1 } },
    ]);
    expect(bystander.closeCode()).toBeUndefined();
    bystander.ws.send(reactions({ heart: 1 }));
    await host.waitForCount(3);
    expect(host.events[2]).toEqual({ type: "reaction", counts: { heart: 1 } });
    host.ws.close();
    bystander.ws.close();
  });

  it("断られた数が上限に届く前なら閉じず、窓が過ぎれば数え直す", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const room = await createRoom();
      const guest = await connectParticipantWs(await joinRoom(room.roomId));
      // 1 通目は通り、残りの (上限 - 1) 通が断られる。上限にはあと 1 つ足りない。
      for (const message of burst(PARTICIPANT_REJECTIONS_BEFORE_CLOSE)) guest.ws.send(message);
      await settle();
      expect(guest.closeCode()).toBeUndefined();

      vi.setSystemTime(Date.now() + PARTICIPANT_REJECTION_WINDOW_MS);
      for (const message of burst(PARTICIPANT_REJECTIONS_BEFORE_CLOSE)) guest.ws.send(message);
      await settle();
      expect(guest.closeCode()).toBeUndefined();
      guest.ws.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("窓より長く、1 秒ごとに送り続ける接続は閉じない", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const room = await createRoom();
      const host = await connectHostWs(room);
      await host.waitForCount(1);
      const guest = await connectParticipantWs(await joinRoom(room.roomId));
      const sends = Math.ceil((PARTICIPANT_REJECTION_WINDOW_MS * 2) / 1000);
      for (let i = 0; i < sends; i += 1) {
        guest.ws.send(reactions({ clap: 1 }));
        await host.waitForCount(i + 2);
        vi.setSystemTime(Date.now() + 1000);
      }
      expect(guest.closeCode()).toBeUndefined();
      host.ws.close();
      guest.ws.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("IP の予算で断られただけの接続は、何通送っても閉じない (同じ Wi-Fi の人を巻き込まない)", async () => {
    const room = await createRoom();
    const shared = randomIp();
    const key = await clientIpKey(
      new Request(ORIGIN, { headers: { [IP_HEADER]: shared } }),
      env.SESSION_SECRET,
    );
    await runInDurableObject(env.ROOM.getByName(room.roomId), async (r: Room) => {
      for (let i = 0; i < REACTION_REQUESTS_PER_IP_PER_10S; i += 1) {
        r.relayReactions(`fill-${i}`, key, { clap: 1 });
      }
    });
    const guest = await connectParticipantWs({ ...(await joinRoom(room.roomId)), ip: shared });

    for (const message of burst(PARTICIPANT_REJECTIONS_BEFORE_CLOSE + 5)) guest.ws.send(message);
    await settle();

    expect(guest.closeCode()).toBeUndefined();
    guest.ws.close();
  });
});

describe("期限切れのルームと、素性の分からない接続", () => {
  it("期限が切れたルームへ参加者がメッセージを送ると、1001 で閉じる", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const room = await createRoom();
      const guest = await connectParticipantWs(await joinRoom(room.roomId));
      vi.setSystemTime(Date.now() + ROOM_TTL_MS);
      guest.ws.send(reactions({ clap: 1 }));
      await vi.waitFor(() => expect(guest.closeCode()).toBe(WS_GOING_AWAY));
    } finally {
      vi.useRealTimers();
    }
  });

  it("attachment が壊れた接続は 1008 で閉じ、host として ack を通さない", async () => {
    const room = await createRoom();
    const comment = await postedComment(await joinRoom(room.roomId), { text: "消えない" });
    const guest = await connectParticipantWs(await joinRoom(room.roomId));
    await runInDurableObject(env.ROOM.getByName(room.roomId), async (r: Room) => {
      const [socket] = (r as unknown as { ctx: DurableObjectState }).ctx.getWebSockets(
        "participant",
      );
      socket?.serializeAttachment({ role: "unknown" });
    });

    guest.ws.send(JSON.stringify({ type: "ack", seq: comment.seq }));
    await vi.waitFor(() => expect(guest.closeCode()).toBe(WS_POLICY_VIOLATION));
    expect(await snapshotComments(room)).toEqual([comment]);
  });
});

describe("接続の数の制限", () => {
  it("同じユーザーが 2 本目をつなぐと、1 本目は閉じられる", async () => {
    const room = await createRoom();
    const session = await joinRoom(room.roomId);
    const first = await connectParticipantWs(session);
    const second = await connectParticipantWs(session);

    await vi.waitFor(() => expect(first.closeCode()).toBe(PARTICIPANT_SOCKET_REPLACED_CLOSE_CODE));
    expect(second.closeCode()).toBeUndefined();

    const host = await connectHostWs(room);
    await host.waitForCount(1);
    second.ws.send(reactions({ clap: 1 }));
    await host.waitForCount(2);
    host.ws.close();
    second.ws.close();
  });

  it("別のユーザーの接続は閉じない", async () => {
    const room = await createRoom();
    const [a, b] = [
      await connectParticipantWs(await joinRoom(room.roomId)),
      await connectParticipantWs(await joinRoom(room.roomId)),
    ];
    await settle();
    expect([a.closeCode(), b.closeCode()]).toEqual([undefined, undefined]);
    a.ws.close();
    b.ws.close();
  });

  it("POST /leave でその人の接続が閉じる", async () => {
    const room = await createRoom();
    const session = await joinRoom(room.roomId);
    const other = await connectParticipantWs(await joinRoom(room.roomId));
    const guest = await connectParticipantWs(session);

    const left = await postJson(`/api/rooms/${room.roomId}/leave`, {}, { Cookie: session.cookie });
    expect(left.status).toBe(204);

    await vi.waitFor(() => expect(guest.closeCode()).toBeDefined());
    await settle();
    expect(other.closeCode()).toBeUndefined();
    other.ws.close();
  });
});

describe("リアクションの IP ごとの上限 (WebSocket)", () => {
  const keyFor = async (ip: string): Promise<string> => {
    const key = await clientIpKey(
      new Request(ORIGIN, { headers: { [IP_HEADER]: ip } }),
      env.SESSION_SECRET,
    );
    if (key === null) throw new Error("IP の鍵が作られなかった");
    return key;
  };

  it("同じ IP の接続の試みは、1 分に上限まで。超えると 429 で、別の IP は通る", async () => {
    const room = await createRoom();
    const shared = randomIp();
    const session = { ...(await joinRoom(room.roomId)), ip: shared };
    const key = await keyFor(shared);
    // 上限ぶん (数百回) を HTTP で開くと遅いので、Worker が付けるのと同じ素性で Room を直接開いて使い切る。
    const statuses = await runInDurableObject(env.ROOM.getByName(room.roomId), async (r: Room) => {
      const result: number[] = [];
      for (let i = 0; i < PARTICIPANT_CONNECTS_PER_IP_PER_MINUTE + 1; i += 1) {
        const res = await r.fetch(
          new Request(`${ORIGIN}/`, {
            headers: {
              Upgrade: "websocket",
              [SOCKET_IDENTITY_HEADER]: JSON.stringify({
                role: "participant",
                userId: "someone",
                ipKey: key,
              }),
            },
          }),
        );
        result.push(res.status);
      }
      return result;
    });
    expect(statuses.filter((status) => status === 101)).toHaveLength(
      PARTICIPANT_CONNECTS_PER_IP_PER_MINUTE,
    );
    expect(statuses.at(-1)).toBe(429);

    expect((await openParticipantSocket(session)).status).toBe(429);
    expect((await openParticipantSocket({ ...session, ip: randomIp() })).status).toBe(101);
  });

  const relayMany = (
    roomId: string,
    key: string | null,
    count: number,
    prefix = "user",
  ): Promise<number> =>
    runInDurableObject(env.ROOM.getByName(roomId), async (room: Room) => {
      let accepted = 0;
      for (let i = 0; i < count; i += 1) {
        if (room.relayReactions(`${prefix}-${i}`, key, { clap: 1 }) === "ok") accepted += 1;
      }
      return accepted;
    });

  it("同じ IP の別々のユーザーは上限まで通り、超えた分は捨てる。別の IP には影響しない", async () => {
    const room = await createRoom();
    const shared = await keyFor(randomIp());
    expect(await relayMany(room.roomId, shared, REACTION_REQUESTS_PER_IP_PER_10S + 5)).toBe(
      REACTION_REQUESTS_PER_IP_PER_10S,
    );
    expect(await relayMany(room.roomId, await keyFor(randomIp()), 1, "other")).toBe(1);
  });

  it("WebSocket のメッセージにも IP の上限が効く (接続に保存した IP の鍵で数える)", async () => {
    const room = await createRoom();
    const shared = randomIp();
    await relayMany(room.roomId, await keyFor(shared), REACTION_REQUESTS_PER_IP_PER_10S, "fill");
    const host = await connectHostWs(room);
    await host.waitForCount(1);
    const exhausted = await connectParticipantWs({ ...(await joinRoom(room.roomId)), ip: shared });
    const other = await connectParticipantWs(await joinRoom(room.roomId));

    exhausted.ws.send(reactions({ clap: 1 }));
    await settle();
    expect(host.events).toHaveLength(1);
    expect(exhausted.closeCode()).toBeUndefined();

    other.ws.send(reactions({ heart: 1 }));
    await host.waitForCount(2);
    expect(host.events[1]).toEqual({ type: "reaction", counts: { heart: 1 } });
    for (const socket of [host, exhausted, other]) socket.ws.close();
  });

  it("IP の上限で断られた分は、ユーザーの間隔を使わない", async () => {
    const room = await createRoom();
    const key = await keyFor(randomIp());
    await relayMany(room.roomId, key, REACTION_REQUESTS_PER_IP_PER_10S);
    const reasons = await runInDurableObject(env.ROOM.getByName(room.roomId), async (r: Room) => [
      r.relayReactions("victim", key, { clap: 1 }),
      r.relayReactions("victim", key, { clap: 1 }),
    ]);
    expect(reasons).toEqual(["ip_rate_limited", "ip_rate_limited"]);
  });

  it("IP の鍵が null (localhost) のときは、ユーザーごとの上限だけ見る", async () => {
    const room = await createRoom();
    expect(await relayMany(room.roomId, null, REACTION_REQUESTS_PER_IP_PER_10S + 5)).toBe(
      REACTION_REQUESTS_PER_IP_PER_10S + 5,
    );
    const reasons = await runInDurableObject(env.ROOM.getByName(room.roomId), async (r: Room) => [
      r.relayReactions("same", null, { clap: 1 }),
      r.relayReactions("same", null, { clap: 1 }),
    ]);
    expect(reasons).toEqual(["ok", "rate_limited"]);
  });
});
