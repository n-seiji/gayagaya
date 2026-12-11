import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { MAX_COMMENT_BODY_CHARS } from "./constants";
import { sealedBodySchema } from "./schemas";
import {
  MAX_SEALED_BODY_LENGTH,
  decodeBase64Url,
  encodeBase64Url,
  generateRoomKeyPair,
  importPrivateKey,
  open,
  seal,
} from "./sealedBody";

const ROOM_ID = "room-0123456789abcdef";

const newHost = async () => {
  const pair = await generateRoomKeyPair();
  return { publicKey: pair.publicKey, privateKey: await importPrivateKey(pair.privateKeyPkcs8) };
};

describe("seal / open", () => {
  it("日本語と絵文字を、同じ文字列のまま開ける", async () => {
    const host = await newHost();
    for (const text of ["こんにちは！", "🎉👨‍👩‍👧 www", "مرحبا بالعالم", "あ"]) {
      const sealed = await seal(text, host.publicKey, ROOM_ID);
      expect(sealed).not.toContain(text);
      expect(await open(sealed, host.privateKey, host.publicKey, ROOM_ID)).toEqual({
        ok: true,
        plaintext: text,
      });
    }
  });

  it("同じ本文でも毎回違う文字列になる", async () => {
    const host = await newHost();
    const [a, b] = [
      await seal("同じ", host.publicKey, ROOM_ID),
      await seal("同じ", host.publicKey, ROOM_ID),
    ];
    expect(a).not.toBe(b);
  });

  it("別のルーム ID では開けない", async () => {
    const host = await newHost();
    const sealed = await seal("ひみつ", host.publicKey, ROOM_ID);
    expect(await open(sealed, host.privateKey, host.publicKey, "other-room-0123456789")).toEqual({
      ok: false,
    });
  });

  it("1 バイトでも書き換えられていたら開けない", async () => {
    const host = await newHost();
    const bytes = decodeBase64Url(await seal("ひみつ", host.publicKey, ROOM_ID));
    if (bytes === null) throw new Error("decode failed");
    // 先頭 (一時公開鍵)、真ん中 (nonce と暗号文)、末尾 (タグ) をそれぞれ変える。
    for (const index of [1, 70, bytes.length - 1]) {
      const tampered = Uint8Array.from(bytes);
      tampered[index] = (tampered[index] ?? 0) ^ 0x01;
      expect(
        await open(encodeBase64Url(tampered), host.privateKey, host.publicKey, ROOM_ID),
      ).toEqual({ ok: false });
    }
  });

  it("別の鍵では開けない", async () => {
    const [host, other] = [await newHost(), await newHost()];
    const sealed = await seal("ひみつ", host.publicKey, ROOM_ID);
    expect(await open(sealed, other.privateKey, other.publicKey, ROOM_ID)).toEqual({ ok: false });
  });

  it.each([
    ["空", ""],
    ["base64url でない", "これは暗号文ではない"],
    ["短すぎる", "AAAA"],
    ["平文", "hello world"],
  ])("%s の入力は、投げずに失敗を返す", async (_label, input) => {
    const host = await newHost();
    expect(await open(input, host.privateKey, host.publicKey, ROOM_ID)).toEqual({ ok: false });
  });

  it("公開鍵の形が違えば、封をするときに落ちる (鍵の中身は出さない)", async () => {
    const bad = new Uint8Array(65).fill(7);
    await expect(seal("x", bad, ROOM_ID)).rejects.toThrow(/^Couldn't seal the comment\.$/);
  });
});

describe("MAX_SEALED_BODY_LENGTH", () => {
  it("4 バイトの絵文字を上限まで並べた本文が収まり、その長さちょうどになる", async () => {
    const host = await newHost();
    const sealed = await seal("🎉".repeat(MAX_COMMENT_BODY_CHARS), host.publicKey, ROOM_ID);
    expect(sealed.length).toBe(MAX_SEALED_BODY_LENGTH);
    expect(v.is(sealedBodySchema, sealed)).toBe(true);
  });
});

describe("base64url", () => {
  it("往復でき、不正な文字は null にする", () => {
    const bytes = Uint8Array.from([0, 250, 251, 252, 253, 254, 255]);
    expect(decodeBase64Url(encodeBase64Url(bytes))).toEqual(bytes);
    expect(encodeBase64Url(bytes)).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeBase64Url("a+b/")).toBeNull();
    expect(decodeBase64Url("a")).toBeNull();
  });
});
