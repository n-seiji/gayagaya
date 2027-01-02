import type { Comment } from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import { hasTippersAfter } from "./hasTippers";

const comment = (
  seq: number,
  superchatAmount: Comment["superchatAmount"],
  userId = "a",
): Comment => ({
  id: `c-${seq}`,
  body: "x",
  direction: "rtl",
  superchatAmount,
  flowSpeed: "normal",
  textSize: "medium",
  seq,
  createdAt: seq,
  user: { id: userId, name: userId },
});

describe("hasTippersAfter", () => {
  it("スパチャのコメントが届いたら true になり、普通のコメントでは変わらない", () => {
    expect(hasTippersAfter(false, { type: "comment", comment: comment(1, null) })).toBe(false);
    expect(hasTippersAfter(false, { type: "comment", comment: comment(2, 500) })).toBe(true);
    expect(hasTippersAfter(true, { type: "comment", comment: comment(3, null) })).toBe(true);
  });

  it("history は全部から数え直す (削除や終了で false に戻る)", () => {
    expect(
      hasTippersAfter(true, { type: "history", comments: [comment(1, null)], exportable: true }),
    ).toBe(false);
    expect(
      hasTippersAfter(false, { type: "history", comments: [comment(1, 100)], exportable: true }),
    ).toBe(true);
    expect(hasTippersAfter(true, { type: "history", comments: [], exportable: true })).toBe(false);
  });

  it("コメントに関係ないイベントでは変えない", () => {
    expect(hasTippersAfter(true, { type: "quiz-shortcut", registered: true })).toBe(true);
  });
});
