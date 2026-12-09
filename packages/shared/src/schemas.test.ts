import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { NICKNAME_MAX_CHARS } from "./constants";
import {
  createCommentRequestSchema,
  hostMessageSchema,
  joinRequestSchema,
  roomIdSchema,
} from "./schemas";

describe("joinRequestSchema", () => {
  it("前後の空白を取り除く", () => {
    expect(v.parse(joinRequestSchema, { nickname: "  たろう  " }).nickname).toBe("たろう");
  });

  it("空、空白だけ、21 文字は落ち、絵文字はコードポイントで数えて 20 文字まで通る", () => {
    expect(v.is(joinRequestSchema, { nickname: "   " })).toBe(false);
    expect(v.is(joinRequestSchema, { nickname: "あ".repeat(NICKNAME_MAX_CHARS + 1) })).toBe(false);
    expect(v.is(joinRequestSchema, { nickname: "🎉".repeat(NICKNAME_MAX_CHARS) })).toBe(true);
  });
});

describe("joinRequestSchema の文字種", () => {
  it.each([
    ["ゼロ幅スペース", "\u200b"],
    ["ゼロ幅スペースだけ混じった名前", "た\u200bろう"],
    ["右から左への上書き", "abc\u202edef"],
    ["ZWJ", "た\u200dろう"],
    ["NUL", "た\u0000ろう"],
    ["途中の改行", "た\nろう"],
    ["タブ", "た\tろう"],
  ])("ニックネームに %s を含むと落ちる", (_label, nickname) => {
    expect(v.is(joinRequestSchema, { nickname })).toBe(false);
  });

  it("日本語・アラビア語・絵文字のニックネームは通る", () => {
    for (const nickname of ["たろう", "مرحبا", "🎉たろう"]) {
      expect(v.is(joinRequestSchema, { nickname })).toBe(true);
    }
  });
});

describe("createCommentRequestSchema の本文の文字種", () => {
  const parseBody = (body: string): boolean =>
    v.is(createCommentRequestSchema, { body, clientId: crypto.randomUUID() });

  it.each([
    ["NUL", "a\u0000b"],
    ["途中の改行", "a\nb"],
    ["タブ", "a\tb"],
    ["右から左への上書き", "a\u202eb"],
    ["左から右への埋め込み", "a\u202ab"],
    ["方向の分離 (isolate)", "a\u2066b"],
    ["方向の分離の終わり", "a\u2069b"],
  ])("本文に %s を含むと落ちる", (_label, body) => {
    expect(parseBody(body)).toBe(false);
  });

  it("ZWJ や異体字セレクタを使う絵文字、日本語、アラビア語は通る", () => {
    for (const body of ["👨\u200d👩\u200d👧", "❤\ufe0f", "こんにちは！", "مرحبا بالعالم"]) {
      expect(parseBody(body)).toBe(true);
    }
  });
});

describe("hostMessageSchema", () => {
  it("ack は 0 以上の整数の seq を持つものだけ通す", () => {
    expect(v.is(hostMessageSchema, { type: "ack", seq: 3 })).toBe(true);
    expect(v.is(hostMessageSchema, { type: "ack", seq: -1 })).toBe(false);
    expect(v.is(hostMessageSchema, { type: "ack", seq: 1.5 })).toBe(false);
    expect(v.is(hostMessageSchema, { type: "ping" })).toBe(false);
  });
});

describe("roomIdSchema", () => {
  it("URL-safe な 16 文字以上だけ通す", () => {
    expect(v.is(roomIdSchema, "abcdefghij_klmn-op")).toBe(true);
    expect(v.is(roomIdSchema, "short")).toBe(false);
    expect(v.is(roomIdSchema, "abcdefghij/klmnopq")).toBe(false);
  });
});
