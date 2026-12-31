import type { Comment } from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import { sameCommentRow, sameUserRow } from "./rowSame";

const comment: Comment = {
  id: "c-1",
  body: "こんにちは",
  direction: "rtl",
  superchatAmount: null,
  flowSpeed: "normal",
  textSize: "medium",
  seq: 1,
  createdAt: 1000,
  user: { id: "u-1", name: "Aさん" },
};

describe("sameCommentRow", () => {
  it("別のオブジェクトでも、行に出る項目が同じなら同じ行とみなす", () => {
    expect(sameCommentRow(comment, { ...comment, user: { ...comment.user } })).toBe(true);
  });

  it("行に出ない項目 (seq・流れる速さ・文字の大きさ) だけが違っても、作り直さない", () => {
    expect(sameCommentRow(comment, { ...comment, seq: 9, flowSpeed: "fast" })).toBe(true);
  });

  it.each([
    ["本文", { body: "変えた" }],
    ["向き", { direction: "ltr" }],
    ["時刻", { createdAt: 2000 }],
    ["金額", { superchatAmount: 500 }],
    ["名前", { user: { id: "u-1", name: "Bさん" } }],
  ] as const)("%s が違えば別の行", (_label, change) => {
    expect(sameCommentRow(comment, { ...comment, ...change })).toBe(false);
  });
});

describe("sameUserRow", () => {
  const user = { id: "u-1", name: "Aさん", total: 500 };

  it("名前と合計が同じなら同じ行", () => {
    expect(sameUserRow(user, { ...user })).toBe(true);
  });

  it.each([{ name: "Bさん" }, { total: 600 }])("%j が違えば別の行", (change) => {
    expect(sameUserRow(user, { ...user, ...change })).toBe(false);
  });
});
