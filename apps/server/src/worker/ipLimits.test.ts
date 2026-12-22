import { env, runInDurableObject } from "cloudflare:test";
import {
  COMMENTS_PER_IP_PER_10S,
  JOINS_PER_IP_PER_MINUTE,
  type SealedBody,
} from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import { clientIpKey } from "./clientIp";
import type { Room } from "./room";
import {
  IP_HEADER,
  LOCAL_ORIGIN,
  ORIGIN,
  cookieFrom,
  createRoom,
  joinRequest,
  joinRoom,
  postComment,
  postJson,
  randomIp,
  sealForRoom,
} from "./test-helpers";

const IP_LIMITED_MESSAGE = "Too many posts from this network. Wait a few seconds.";
const JOIN_LIMITED_MESSAGE = "Too many people joined from this network. Wait a minute.";
const USER_LIMITED_MESSAGE = "You can post once every 3 seconds. Wait a moment.";

/** Worker が渡す鍵。上限ぶん (数百〜千件) を HTTP で送ると遅いので、鍵で Room を直接呼んで使い切る。 */
const keyFor = async (ip: string): Promise<string> => {
  const key = await clientIpKey(
    new Request(ORIGIN, { headers: { [IP_HEADER]: ip } }),
    env.SESSION_SECRET,
  );
  if (key === null) throw new Error("IP の鍵が作られなかった");
  return key;
};

const inRoom = <T>(roomId: string, task: (room: Room) => Promise<T>): Promise<T> =>
  runInDurableObject(env.ROOM.getByName(roomId), (instance) => task(instance));

const commentInput = () =>
  ({
    body: "hi" as SealedBody,
    direction: "rtl",
    flowSpeed: "normal",
    textSize: "medium",
    clientId: crypto.randomUUID(),
  }) as const;

/** 別々のユーザーが、同じ IP の鍵 (null なら鍵なし) から `count` 件投稿する。通った件数を返す。 */
const postManyComments = (roomId: string, key: string | null, count: number): Promise<number> =>
  inRoom(roomId, async (room) => {
    let accepted = 0;
    for (let i = 0; i < count; i += 1) {
      const result = await room.postComment({ id: `user-${i}`, name: "a" }, commentInput(), key);
      if (result.ok) accepted += 1;
    }
    return accepted;
  });

const joinMany = (roomId: string, key: string | null, count: number): Promise<number> =>
  inRoom(roomId, async (room) => {
    let admitted = 0;
    for (let i = 0; i < count; i += 1) if ((await room.admitJoin(key)).ok) admitted += 1;
    return admitted;
  });

const bodyOf = async (res: Response): Promise<unknown> => res.json();

describe("コメントの IP ごとの上限", () => {
  it("同じ IP の別々のユーザーは上限まで通り、残りは IP 用の 429。別の IP には影響しない", async () => {
    const room = await createRoom();
    const shared = randomIp();
    expect(
      await postManyComments(room.roomId, await keyFor(shared), COMMENTS_PER_IP_PER_10S + 5),
    ).toBe(COMMENTS_PER_IP_PER_10S);

    const rejected = await postComment({ ...(await joinRoom(room.roomId)), ip: shared });
    expect(rejected.status).toBe(429);
    expect(await bodyOf(rejected)).toEqual({ error: IP_LIMITED_MESSAGE, code: "post-ip-limited" });
    expect((await postComment(await joinRoom(room.roomId))).status).toBe(201);
  });

  it("参加し直しても、同じ IP の予算は戻らない", async () => {
    const room = await createRoom();
    const shared = randomIp();
    await postManyComments(room.roomId, await keyFor(shared), COMMENTS_PER_IP_PER_10S);
    const rejoined = { ...(await joinRoom(room.roomId)), ip: shared };
    expect((await postComment(rejoined)).status).toBe(429);
  });

  it("1 人の 3 秒の上限は、IP の予算に余裕があっても効く", async () => {
    const guest = await joinRoom((await createRoom()).roomId);
    expect((await postComment(guest)).status).toBe(201);
    const second = await postComment(guest);
    expect(second.status).toBe(429);
    expect(await bodyOf(second)).toEqual({
      error: USER_LIMITED_MESSAGE,
      code: "user-rate-limited",
    });
  });

  it("ユーザーの上限で断られた分は、IP の予算を使わない", async () => {
    const room = await createRoom();
    const shared = randomIp();
    const spammer = { ...(await joinRoom(room.roomId)), ip: shared };
    const neighbour = { ...(await joinRoom(room.roomId)), ip: shared };
    await postComment(spammer);
    for (let i = 0; i < 20; i += 1) await postComment(spammer);
    await postManyComments(room.roomId, await keyFor(shared), COMMENTS_PER_IP_PER_10S - 2);
    expect((await postComment(neighbour)).status).toBe(201);
  });
});

describe("参加の IP ごとの上限", () => {
  it("同じ IP の参加は上限まで通り、残りは 429。別のルームと別の IP には影響しない", async () => {
    const [room, other] = [await createRoom(), await createRoom()];
    const shared = randomIp();
    expect(await joinMany(room.roomId, await keyFor(shared), JOINS_PER_IP_PER_MINUTE + 2)).toBe(
      JOINS_PER_IP_PER_MINUTE,
    );

    const rejected = await joinRequest(room.roomId, "はなこ", shared);
    expect(rejected.status).toBe(429);
    expect(await bodyOf(rejected)).toEqual({
      error: JOIN_LIMITED_MESSAGE,
      code: "join-ip-limited",
    });
    expect((await joinRequest(other.roomId, "はなこ", shared)).status).toBe(200);
    expect((await joinRequest(room.roomId, "はなこ", randomIp())).status).toBe(200);
  });
});

describe("ローカルのホスト名 (localhost)", () => {
  it("参加・コメントの IP の上限は掛からない (リアクションは participant.test.ts)", async () => {
    const room = await createRoom();
    expect(await joinMany(room.roomId, null, JOINS_PER_IP_PER_MINUTE + 5)).toBe(
      JOINS_PER_IP_PER_MINUTE + 5,
    );
    expect(await postManyComments(room.roomId, null, COMMENTS_PER_IP_PER_10S + 5)).toBe(
      COMMENTS_PER_IP_PER_10S + 5,
    );
  });

  it("ユーザーごとの上限は、localhost でも効く", async () => {
    const room = await createRoom();
    const joined = await postJson(
      `/api/rooms/${room.roomId}/join`,
      { nickname: "a" },
      {},
      LOCAL_ORIGIN,
    );
    expect(joined.status).toBe(200);
    const post = async () =>
      postJson(
        `/api/rooms/${room.roomId}/comments`,
        {
          body: await sealForRoom("hi", room.roomId),
          direction: "rtl",
          clientId: crypto.randomUUID(),
        },
        { Cookie: cookieFrom(joined) },
        LOCAL_ORIGIN,
      );
    expect((await post()).status).toBe(201);
    const second = await post();
    expect(second.status).toBe(429);
    expect(await bodyOf(second)).toEqual({
      error: USER_LIMITED_MESSAGE,
      code: "user-rate-limited",
    });
  });
});

describe("IP の上限で断られた分は、ユーザーの間隔を使わない", () => {
  it("コメント: 断られた直後の同じユーザーの要求も、ユーザー用ではなく IP 用の 429", async () => {
    const room = await createRoom();
    const shared = randomIp();
    await postManyComments(room.roomId, await keyFor(shared), COMMENTS_PER_IP_PER_10S);
    const victim = { ...(await joinRoom(room.roomId)), ip: shared };
    for (let i = 0; i < 2; i += 1) {
      const rejected = await postComment(victim);
      expect(rejected.status).toBe(429);
      expect(await bodyOf(rejected)).toEqual({
        error: IP_LIMITED_MESSAGE,
        code: "post-ip-limited",
      });
    }
  });
});
