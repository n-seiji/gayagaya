import { env, runInDurableObject } from "cloudflare:test";
import {
  COMMENTS_PER_IP_PER_10S,
  JOINS_PER_IP_PER_MINUTE,
  REACTION_REQUESTS_PER_IP_PER_10S,
} from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import { clientIpKey } from "./clientIp";
import {
  IP_HEADER,
  ORIGIN,
  createRoom,
  joinRequest,
  joinRoom,
  postComment,
  postReaction,
  randomIp,
  type Joined,
} from "./test-helpers";

const IP_LIMITED_MESSAGE = "この接続からの投稿が多すぎます。少し待ってください";
const JOIN_LIMITED_MESSAGE = "この接続からの参加が多すぎます。少し待ってください";

/** 参加は別々の IP から (参加の上限に当たらないように) 済ませ、投稿だけを `ip` から送らせる。 */
const guestsPostingFrom = async (
  roomId: string,
  ip: string,
  count: number,
): Promise<readonly Joined[]> => {
  const joined = await Promise.all(Array.from({ length: count }, () => joinRoom(roomId)));
  return joined.map((guest) => ({ ...guest, ip }));
};

const statusesOf = async (responses: readonly Promise<Response>[]): Promise<readonly number[]> =>
  (await Promise.all(responses)).map((res) => res.status);

describe("コメントの IP ごとの上限", () => {
  it("同じ IP の別々のユーザーは上限まで通り、残りは IP 用の 429。別の IP には影響しない", async () => {
    const room = await createRoom();
    const shared = randomIp();
    const guests = await guestsPostingFrom(room.roomId, shared, COMMENTS_PER_IP_PER_10S + 5);
    const statuses = await statusesOf(guests.map((guest) => postComment(guest)));
    expect(statuses.filter((s) => s === 201)).toHaveLength(COMMENTS_PER_IP_PER_10S);
    expect(statuses.filter((s) => s === 429)).toHaveLength(5);

    const rejected = await postComment({ ...(await joinRoom(room.roomId)), ip: shared });
    expect(((await rejected.json()) as { error: string }).error).toBe(IP_LIMITED_MESSAGE);
    expect((await postComment(await joinRoom(room.roomId))).status).toBe(201);
  });

  it("参加し直しても、同じ IP の予算は戻らない", async () => {
    const room = await createRoom();
    const shared = randomIp();
    const guests = await guestsPostingFrom(room.roomId, shared, COMMENTS_PER_IP_PER_10S);
    await statusesOf(guests.map((guest) => postComment(guest)));
    const rejoined = { ...(await joinRoom(room.roomId)), ip: shared };
    expect((await postComment(rejoined)).status).toBe(429);
  });

  it("1 人の 1 秒の上限は、IP の予算に余裕があっても効く", async () => {
    const guest = await joinRoom((await createRoom()).roomId);
    expect((await postComment(guest)).status).toBe(201);
    const second = await postComment(guest);
    expect(second.status).toBe(429);
    expect(((await second.json()) as { error: string }).error).toBe("投稿の間隔が短すぎます");
  });

  it("ユーザーの上限で断られた分は、IP の予算を使わない", async () => {
    const room = await createRoom();
    const shared = randomIp();
    const [spammer, neighbour] = await guestsPostingFrom(room.roomId, shared, 2);
    await postComment(spammer as Joined);
    for (let i = 0; i < COMMENTS_PER_IP_PER_10S; i += 1) await postComment(spammer as Joined);
    expect((await postComment(neighbour as Joined)).status).toBe(201);
  });
});

describe("リアクションの IP ごとの上限", () => {
  it("同じ IP のリクエストは上限まで通り、超えた分は IP 用の 429。別の IP には影響しない", async () => {
    const room = await createRoom();
    const shared = randomIp();
    // 上限ぶん (数百件) を HTTP で送ると遅いので、Worker が渡す鍵で Room を直接呼んで使い切る。
    const key = await clientIpKey(
      new Request(ORIGIN, { headers: { [IP_HEADER]: shared } }),
      env.SESSION_SECRET,
    );
    const results = await runInDurableObject(env.ROOM.getByName(room.roomId), async (instance) => {
      const posted = Array.from({ length: REACTION_REQUESTS_PER_IP_PER_10S + 1 }, (_, i) =>
        instance.postReactions({ id: `user-${i}`, name: "a" }, { clap: 1 }, key),
      );
      return Promise.all(posted);
    });
    expect(results.filter((r) => r.ok)).toHaveLength(REACTION_REQUESTS_PER_IP_PER_10S);

    const rejected = await postReaction(
      { ...(await joinRoom(room.roomId)), ip: shared },
      { clap: 1 },
    );
    expect(rejected.status).toBe(429);
    expect(((await rejected.json()) as { error: string }).error).toBe(IP_LIMITED_MESSAGE);
    expect((await postReaction(await joinRoom(room.roomId), { clap: 1 })).status).toBe(204);
  });
});

describe("参加の IP ごとの上限", () => {
  it("同じ IP の参加は上限まで通り、残りは 429。別のルームと別の IP には影響しない", async () => {
    const [room, other] = [await createRoom(), await createRoom()];
    const shared = randomIp();
    const statuses = await statusesOf(
      Array.from({ length: JOINS_PER_IP_PER_MINUTE + 2 }, () =>
        joinRequest(room.roomId, "はなこ", shared),
      ),
    );
    expect(statuses.filter((s) => s === 200)).toHaveLength(JOINS_PER_IP_PER_MINUTE);
    expect(statuses.filter((s) => s === 429)).toHaveLength(2);

    const rejected = await joinRequest(room.roomId, "はなこ", shared);
    expect(((await rejected.json()) as { error: string }).error).toBe(JOIN_LIMITED_MESSAGE);
    expect((await joinRequest(other.roomId, "はなこ", shared)).status).toBe(200);
    expect((await joinRequest(room.roomId, "はなこ", randomIp())).status).toBe(200);
  });
});
