import { SELF, env, runInDurableObject } from "cloudflare:test";
import { roomInfoSchema, serverConfigSchema } from "@gayagaya/shared";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import worker from "./index";
import { CONFIG_KEY, type RoomConfig } from "./roomConfig";
import { createGoogleRoom, envWith, requestRoomWith } from "./google-test-helpers";
import {
  IP_HEADER,
  ORIGIN,
  TEST_PUBLIC_KEY,
  createRoom,
  randomIp,
  requestRoomAt,
} from "./test-helpers";

/** Google の資格情報が無いデプロイ。 */
const withoutGoogle = (request: Request): Promise<Response> =>
  worker.fetch(request, envWith({ GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" }));

const infoOf = async (roomId: string) =>
  v.parse(roomInfoSchema, await (await SELF.fetch(`${ORIGIN}/api/rooms/${roomId}`)).json());

describe("GET /api/config", () => {
  it("Google の資格情報があれば googleSignIn: true を返す", async () => {
    const res = await SELF.fetch(`${ORIGIN}/api/config`);
    expect(res.status).toBe(200);
    expect(v.parse(serverConfigSchema, await res.json())).toEqual({ googleSignIn: true });
  });

  it.each([
    ["どちらも無い", { GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" }],
    ["secret だけ無い", { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "" }],
    ["ID だけ無い", { GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "secret" }],
  ])("%s なら googleSignIn: false で、secret を載せない", async (_label, overrides) => {
    const res = await worker.fetch(new Request(`${ORIGIN}/api/config`), envWith(overrides));
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ googleSignIn: false });
    expect(text).not.toContain("secret");
  });
});

describe("POST /api/rooms の参加方法", () => {
  it("指定が公開鍵だけならニックネームのルームになり、情報に access が載る", async () => {
    const room = await createRoom();
    expect(await infoOf(room.roomId)).toMatchObject({ access: "nickname" });
  });

  it("google のルームは access: google になり、許可ドメインは情報に載らない", async () => {
    const roomId = await createGoogleRoom(["example.com"]);
    const info = await infoOf(roomId);
    expect(info.access).toBe("google");
    expect(Object.keys(info).sort()).toEqual(["access", "expiresAt", "publicKey", "roomId"]);
  });

  it("許可ドメインは小文字にして、重複を除いて保存する", async () => {
    const roomId = await createGoogleRoom(["Example.COM", "example.com", "corp.example.jp"]);
    const config = await runInDurableObject(env.ROOM.getByName(roomId), (_room, state) =>
      state.storage.kv.get<RoomConfig>(CONFIG_KEY),
    );
    expect(config?.access).toBe("google");
    expect(config?.allowedDomains).toEqual(["example.com", "corp.example.jp"]);
  });

  it("Google の資格情報が無いデプロイでは google のルームを 400 で断る", async () => {
    const res = await withoutGoogle(
      new Request(`${ORIGIN}/api/rooms`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ access: "google", publicKey: TEST_PUBLIC_KEY }),
      }),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; code?: string };
    expect(body.error).toMatch(/Google sign-in/);
    expect(body.code).toBe("google-unavailable");
  });

  it.each([
    ["ニックネームのルームに許可ドメイン", { allowedDomains: ["example.com"] }],
    ["ホスト名でない許可ドメイン", { access: "google", allowedDomains: ["not a domain"] }],
    [
      "11 件の許可ドメイン",
      { access: "google", allowedDomains: Array.from({ length: 11 }, (_, i) => `d${i}.com`) },
    ],
    ["知らない access", { access: "password" }],
  ])("%s は 400", async (_label, body) => {
    expect((await requestRoomWith(body)).status).toBe(400);
  });

  it("壊れた JSON は 400", async () => {
    const res = await SELF.fetch(`${ORIGIN}/api/rooms`, {
      method: "POST",
      headers: { [IP_HEADER]: randomIp() },
      body: "{oops",
    });
    expect(res.status).toBe(400);
  });

  it("断られた作成は、1 日 3 つまでの枠を使わない", async () => {
    const headers = { [IP_HEADER]: randomIp() };
    for (let i = 0; i < 5; i += 1) {
      const bad = await requestRoomWith({ access: "password" }, headers);
      expect(bad.status).toBe(400);
    }
    for (let i = 0; i < 3; i += 1) {
      expect((await requestRoomAt(ORIGIN, headers)).status).toBe(201);
    }
  });
});
