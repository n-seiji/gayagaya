import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import {
  ROOM_CREATIONS_PER_IP,
  ROOM_CREATION_LIMIT_MESSAGE,
  ROOM_CREATION_WINDOW_MS,
} from "@gayagaya/shared";
import { describe, expect, it, vi } from "vitest";
import { clientIpKey } from "./clientIp";
import { CREATIONS_KEY } from "./limiter";
import * as tokens from "./tokens";
import {
  IP_HEADER,
  LOCAL_ORIGIN,
  ORIGIN,
  createRoom,
  randomIp,
  requestRoomAt,
} from "./test-helpers";

const requestRoom = (ip: string): Promise<Response> => requestRoomAt(ORIGIN, { [IP_HEADER]: ip });

const limiterFor = async (ip: string) => {
  const key = await clientIpKey(
    new Request(ORIGIN, { headers: { [IP_HEADER]: ip } }),
    env.SESSION_SECRET,
  );
  if (key === null) throw new Error("IP の鍵が作られなかった");
  return env.LIMITER.getByName(key);
};

const storedCreations = async (ip: string): Promise<readonly number[]> =>
  runInDurableObject(
    await limiterFor(ip),
    (_instance, state) => state.storage.kv.get<number[]>(CREATIONS_KEY) ?? [],
  );

const fillQuota = async (ip: string): Promise<void> => {
  for (let i = 0; i < ROOM_CREATIONS_PER_IP; i += 1) await createRoom(ip);
};

/** 記録を窓の長さだけ過去にずらす。時計を進める代わりに、期限切れのルームのテストと同じやり方をとる。 */
const ageCreations = async (ip: string, count: number): Promise<void> =>
  runInDurableObject(await limiterFor(ip), (_instance, state) => {
    const stamps = state.storage.kv.get<number[]>(CREATIONS_KEY) ?? [];
    state.storage.kv.put(
      CREATIONS_KEY,
      stamps.map((at, index) => (index < count ? at - ROOM_CREATION_WINDOW_MS - 1 : at)),
    );
  });

describe("POST /api/rooms の IP 制限", () => {
  it("同じ IP は 3 つまで作れ、4 つ目は 429 と理由の文を返す。別の IP は作れる", async () => {
    const ip = randomIp();
    await fillQuota(ip);
    const limited = await requestRoom(ip);
    expect(limited.status).toBe(429);
    const body = (await limited.json()) as { error: string; code?: string };
    expect(body.error).toBe(ROOM_CREATION_LIMIT_MESSAGE);
    expect(body.code).toBe("room-creation-limited");
    expect((await requestRoom(randomIp())).status).toBe(201);
  });

  it("ローカルのホスト名 (localhost) では、ヘッダーが無くても上限を超えて作れる", async () => {
    const statuses = await Promise.all(
      Array.from(
        { length: ROOM_CREATIONS_PER_IP + 1 },
        async () => (await requestRoomAt(LOCAL_ORIGIN)).status,
      ),
    );
    expect(statuses).toEqual(Array.from({ length: ROOM_CREATIONS_PER_IP + 1 }, () => 201));
    for (const host of ["http://127.0.0.1", "http://[::1]"]) {
      expect((await requestRoomAt(host, { [IP_HEADER]: randomIp() })).status).toBe(201);
    }
  });

  it("ローカルでないホストでヘッダーが無いときは、全員で 1 つの区画を共有して上限が掛かる", async () => {
    for (let i = 0; i < ROOM_CREATIONS_PER_IP; i += 1) {
      expect((await requestRoomAt(ORIGIN)).status).toBe(201);
    }
    const limited = await requestRoomAt(ORIGIN);
    expect(limited.status).toBe(429);
    expect(((await limited.json()) as { error: string }).error).toBe(ROOM_CREATION_LIMIT_MESSAGE);
  });

  it("Origin が別なら 403 で、枠を使わない。同じ Origin と Origin 無し (アプリ、curl) は作れる", async () => {
    const ip = randomIp();
    const foreign = await requestRoomAt(ORIGIN, { [IP_HEADER]: ip, Origin: "http://evil.example" });
    expect(foreign.status).toBe(403);
    expect(((await foreign.json()) as { error: string }).error).toBe(
      "Request blocked: the origin doesn't match.",
    );
    expect((await requestRoomAt(ORIGIN, { [IP_HEADER]: ip, Origin: "null" })).status).toBe(403);
    expect(await storedCreations(ip)).toEqual([]);
    expect((await requestRoomAt(ORIGIN, { [IP_HEADER]: ip, Origin: ORIGIN })).status).toBe(201);
    expect((await requestRoomAt(ORIGIN, { [IP_HEADER]: ip })).status).toBe(201);
    expect(await storedCreations(ip)).toHaveLength(2);
  });

  it("窓から出た分だけ空き、新しい分は残る", async () => {
    const ip = randomIp();
    await fillQuota(ip);
    await ageCreations(ip, 1);
    expect((await requestRoom(ip)).status).toBe(201);
    expect((await requestRoom(ip)).status).toBe(429);
  });

  it("同時に作っても、上限を超えて通らない", async () => {
    const ip = randomIp();
    const statuses = (
      await Promise.all(Array.from({ length: ROOM_CREATIONS_PER_IP + 3 }, () => requestRoom(ip)))
    ).map((res) => res.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(ROOM_CREATIONS_PER_IP);
    expect(statuses.filter((status) => status === 429)).toHaveLength(3);
  });

  it("作れなかったときは枠を使わない", async () => {
    const ip = randomIp();
    const spy = vi.spyOn(tokens, "randomBase64Url");
    try {
      spy.mockImplementationOnce(() => {
        throw new Error("boom");
      });
      expect((await requestRoom(ip)).status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    expect(await storedCreations(ip)).toEqual([]);
    await fillQuota(ip);
  });

  it("保存するのは作成時刻だけで、IP は鍵にも中身にも残らない", async () => {
    const ip = randomIp();
    await createRoom(ip);
    const keyed = await runInDurableObject(await limiterFor(ip), (_instance, state) =>
      JSON.stringify([...state.storage.kv.list()]),
    );
    expect(keyed).not.toContain(ip);
    expect(await storedCreations(ip)).toHaveLength(1);
    const byRawIp = await runInDurableObject(env.LIMITER.getByName(ip), (_instance, state) => [
      ...state.storage.kv.list(),
    ]);
    expect(byRawIp).toEqual([]);
  });
});

describe("Limiter のアラーム", () => {
  it("窓を過ぎた記録だけになったら、アラームがストレージを空にする", async () => {
    const ip = randomIp();
    await fillQuota(ip);
    await ageCreations(ip, ROOM_CREATIONS_PER_IP);
    const limiter = await limiterFor(ip);
    expect(await runDurableObjectAlarm(limiter)).toBe(true);
    const left = await runInDurableObject(limiter, async (_instance, state) => ({
      kv: [...state.storage.kv.list()].length,
      alarm: await state.storage.getAlarm(),
    }));
    expect(left).toEqual({ kv: 0, alarm: null });
  });

  it("新しい記録が残っていれば消さず、その分の期限にアラームを掛け直す", async () => {
    const ip = randomIp();
    await fillQuota(ip);
    await ageCreations(ip, 1);
    const limiter = await limiterFor(ip);
    expect(await runDurableObjectAlarm(limiter)).toBe(true);
    const [first] = await storedCreations(ip);
    const state = await runInDurableObject(limiter, async (_instance, s) => ({
      count: (s.storage.kv.get<number[]>(CREATIONS_KEY) ?? []).length,
      alarm: await s.storage.getAlarm(),
    }));
    expect(state.count).toBe(ROOM_CREATIONS_PER_IP - 1);
    expect(state.alarm).toBe((first ?? 0) + ROOM_CREATION_WINDOW_MS);
  });
});
