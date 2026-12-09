import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { NICKNAME_MAX_CHARS } from "./constants";
import { hostMessageSchema, joinRequestSchema, roomIdSchema } from "./schemas";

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
