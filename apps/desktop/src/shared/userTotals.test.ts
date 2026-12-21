import type { Comment } from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import { rankTippers, userTotals } from "./userTotals";

const comment = (seq: number, overrides: Partial<Comment> = {}): Comment => ({
  id: `c-${seq}`,
  body: `コメント ${seq}`,
  direction: "rtl",
  superchatAmount: null,
  flowSpeed: "normal",
  textSize: "medium",
  seq,
  createdAt: seq * 1000,
  user: { id: "a", name: "Aさん" },
  ...overrides,
});

describe("userTotals", () => {
  it("ニックネームごとに、スパチャの金額を合計して多い順に並べる", () => {
    const totals = userTotals([
      comment(1, { user: { id: "a", name: "Aさん" }, superchatAmount: 500 }),
      comment(2, { user: { id: "b", name: "Bさん" }, superchatAmount: 10000 }),
      comment(3, { user: { id: "a", name: "Aさん" }, superchatAmount: 1000 }),
      comment(4, { user: { id: "c", name: "Cさん" } }),
    ]);
    expect(totals).toEqual([
      { id: "b", name: "Bさん", total: 10000 },
      { id: "a", name: "Aさん", total: 1500 },
      { id: "c", name: "Cさん", total: 0 },
    ]);
  });

  it("同じユーザー ID なら、一番新しいコメントのニックネームを使う", () => {
    const totals = userTotals([
      comment(1, { user: { id: "a", name: "旧名" } }),
      comment(2, { user: { id: "a", name: "新名" } }),
    ]);
    expect(totals).toEqual([{ id: "a", name: "新名", total: 0 }]);
  });

  it("コメントが無ければ空", () => {
    expect(userTotals([])).toEqual([]);
  });
});

describe("rankTippers", () => {
  const tip = (seq: number, id: string, amount: Comment["superchatAmount"]): Comment =>
    comment(seq, { user: { id, name: `${id}さん` }, superchatAmount: amount });

  it("合計が 0 の人は載せず、多い順に順位を付ける", () => {
    const ranked = rankTippers([tip(1, "a", 500), tip(2, "b", null), tip(3, "c", 1000)], 5);
    expect(ranked).toEqual([
      { rank: 1, name: "cさん", score: 1000 },
      { rank: 2, name: "aさん", score: 500 },
    ]);
  });

  it("同額は同順位にし、次の順位は人数ぶん飛ぶ", () => {
    const ranked = rankTippers(
      [tip(1, "a", 1000), tip(2, "b", 1000), tip(3, "c", 500), tip(4, "d", 100)],
      5,
    );
    expect(ranked.map((entry) => entry.rank)).toEqual([1, 1, 3, 4]);
  });

  it("上位の人数で切る", () => {
    const comments = Array.from({ length: 7 }, (_, i) => tip(i + 1, `u${i}`, 100));
    expect(rankTippers(comments, 5)).toHaveLength(5);
  });

  it("スパチャが 1 件も無ければ空になる", () => {
    expect(rankTippers([comment(1)], 5)).toEqual([]);
    expect(rankTippers([], 5)).toEqual([]);
  });
});
