import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { MAX_ALLOWED_DOMAINS } from "./constants";
import { createRoomRequestSchema } from "./roomAccess";
import { encodeBase64Url, generateRoomKeyPair } from "./sealedBody";

const publicKey = encodeBase64Url((await generateRoomKeyPair()).publicKey);
/** 公開鍵は必須なので、ここで見たい指定にはいつも添える。 */
const parse = (input: object) => v.safeParse(createRoomRequestSchema, { publicKey, ...input });

describe("createRoomRequestSchema", () => {
  it("何も指定しなければニックネームだけで入るルームになる", () => {
    const result = parse({});
    expect(result.success && result.output).toEqual({ access: "nickname", publicKey });
  });

  it("google では許可ドメインを小文字にし、前後の空白と重複を取り除く", () => {
    const result = parse({
      access: "google",
      allowedDomains: [" Example.COM ", "example.com", "sub.example.co.jp"],
    });
    expect(result.success && result.output).toEqual({
      access: "google",
      allowedDomains: ["example.com", "sub.example.co.jp"],
      publicKey,
    });
  });

  it("許可ドメインは空でもよい (どの Google アカウントでも入れる)", () => {
    const result = parse({ access: "google", allowedDomains: [] });
    expect(result.success && result.output).toEqual({
      access: "google",
      allowedDomains: [],
      publicKey,
    });
  });

  it("許可ドメインは google のときだけ指定できる", () => {
    expect(parse({ allowedDomains: ["example.com"] }).success).toBe(false);
    expect(parse({ access: "nickname", allowedDomains: [] }).success).toBe(false);
  });

  it("知らない access は落ちる", () => {
    expect(parse({ access: "password" }).success).toBe(false);
  });

  it.each([
    ["@ 付き", "@example.com"],
    ["メールアドレス", "a@example.com"],
    ["ラベルが 1 つだけ", "localhost"],
    ["先頭のハイフン", "-a.example.com"],
    ["空のラベル", "example..com"],
    ["末尾のドット", "example.com."],
    ["スペースを含む", "exa mple.com"],
    ["スキーム付き", "https://example.com"],
    ["ワイルドカード", "*.example.com"],
    ["空文字", ""],
    ["長すぎるラベル", `${"a".repeat(64)}.com`],
  ])("ホスト名でないもの (%s) は落ちる", (_label, domain) => {
    expect(parse({ access: "google", allowedDomains: [domain] }).success).toBe(false);
  });

  it(`許可ドメインは ${MAX_ALLOWED_DOMAINS} 件まで`, () => {
    const domains = (count: number) =>
      Array.from({ length: count }, (_, index) => `d${index}.example.com`);
    expect(parse({ access: "google", allowedDomains: domains(MAX_ALLOWED_DOMAINS) }).success).toBe(
      true,
    );
    expect(
      parse({ access: "google", allowedDomains: domains(MAX_ALLOWED_DOMAINS + 1) }).success,
    ).toBe(false);
  });
});
