import {
  createCommentRequestSchema,
  generateRoomKeyPair,
  importPrivateKey,
  open,
} from "@gayagaya/shared";
import * as v from "valibot";
import { afterEach, describe, expect, it, vi } from "vitest";
import { postComment } from "./api";
import { dictionaries } from "./texts";

const ROOM_ID = "room-0123456789abcdef";

const payload = (body: string) =>
  ({
    body,
    direction: "rtl",
    flowSpeed: "normal",
    textSize: "medium",
    superchatAmount: undefined,
  }) as const;

/** fetch を差し替えて、サーバーに届くリクエストの本文を控える。 */
const stubFetch = (status = 201, code?: string) => {
  const sent: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ error: "server says no", ...(code ? { code } : {}) }), {
        status,
      });
    }),
  );
  return sent;
};

afterEach(() => vi.unstubAllGlobals());

describe("postComment", () => {
  it("本文は封をして送り、平文はリクエストのどこにも載らない。ホストの鍵だけが開ける", async () => {
    const sent = stubFetch();
    const pair = await generateRoomKeyPair();
    const text = "ひみつのコメント🎉";

    const result = await postComment(ROOM_ID, pair.publicKey, payload(`  ${text}  `));

    expect(result).toEqual({ ok: true, data: undefined });
    expect(JSON.stringify(sent)).not.toContain(text);
    const request = v.parse(createCommentRequestSchema, sent[0]);
    const privateKey = await importPrivateKey(pair.privateKeyPkcs8);
    expect(await open(request.body, privateKey, pair.publicKey, ROOM_ID)).toEqual({
      ok: true,
      plaintext: text,
    });
  });

  it.each([
    ["空白だけ", "   "],
    ["改行を含む", "a\nb"],
    ["向きを上書きする文字を含む", "a‮b"],
    ["141 文字", "あ".repeat(141)],
  ])("%s の本文は、封をする前に断り、送らない", async (_label, body) => {
    const sent = stubFetch();
    const pair = await generateRoomKeyPair();
    const result = await postComment(ROOM_ID, pair.publicKey, payload(body));
    expect(result.ok).toBe(false);
    expect(sent).toEqual([]);
  });

  it("本文の問題は、文字数と文字の種類で別の文にする", async () => {
    stubFetch();
    const pair = await generateRoomKeyPair();
    expect(await postComment(ROOM_ID, pair.publicKey, payload("a\nb"))).toEqual({
      ok: false,
      error: dictionaries.en.commentChars,
    });
    expect(await postComment(ROOM_ID, pair.publicKey, payload("あ".repeat(141)))).toEqual({
      ok: false,
      error: dictionaries.en.commentLength(140),
    });
  });

  it("サーバーが code つきで断ったら、その code の文を返す (サーバーの英語の文は出さない)", async () => {
    stubFetch(429, "user-rate-limited");
    const pair = await generateRoomKeyPair();
    expect(await postComment(ROOM_ID, pair.publicKey, payload("やあ"))).toEqual({
      ok: false,
      error: dictionaries.en.apiErrors["user-rate-limited"],
    });
  });

  it.each([
    ["code が無い", undefined],
    ["知らない code", "from-the-future"],
  ])("サーバーが断り、%s ときは、汎用の文を返す", async (_label, code) => {
    stubFetch(500, code);
    const pair = await generateRoomKeyPair();
    expect(await postComment(ROOM_ID, pair.publicKey, payload("やあ"))).toEqual({
      ok: false,
      error: dictionaries.en.genericError,
    });
  });

  it("封をできないとき (公開鍵が使えない) は、投げずに汎用の文を返し、送らない", async () => {
    const sent = stubFetch();
    const result = await postComment(ROOM_ID, new Uint8Array(65).fill(7), payload("やあ"));
    expect(result.ok).toBe(false);
    expect(sent).toEqual([]);
  });
});
