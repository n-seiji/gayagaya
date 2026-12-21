import type { Comment } from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import type { RoomState } from "../shared/types";
import { applyControlEvent, initialControlState, userTotals, type ControlState } from "./state";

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

describe("applyControlEvent", () => {
  it("state は部屋の状態だけを置き換える", () => {
    const state: RoomState = { kind: "creating" };
    const next = applyControlEvent(
      { ...initialControlState, comments: [comment(1)] },
      { type: "state", state },
    );
    expect(next.room).toEqual(state);
    expect(next.comments).toHaveLength(1);
  });

  it("quiz-notice はお知らせだけを置き換え、null で消す", () => {
    const shown = applyControlEvent(initialControlState, { type: "quiz-notice", message: "oops" });
    expect(shown.quizNotice).toBe("oops");
    expect(shown.quiz).toEqual(initialControlState.quiz);
    expect(applyControlEvent(shown, { type: "quiz-notice", message: null }).quizNotice).toBeNull();
  });

  it("quiz-list は用意した問題と出した問題だけを置き換える", () => {
    const quizzes = [
      { id: "q1", question: "?", choices: ["1", "2", "3", "4"], correct: "A" },
    ] as const;
    const next = applyControlEvent(
      { ...initialControlState, comments: [comment(1)] },
      { type: "quiz-list", quizzes, askedIds: ["q1"] },
    );
    expect(next.quizzes).toEqual(quizzes);
    expect(next.askedIds).toEqual(["q1"]);
    expect(next.comments).toHaveLength(1);
  });

  it("quiz はクイズの状態だけを置き換える", () => {
    const next = applyControlEvent(
      { ...initialControlState, comments: [comment(1)] },
      { type: "quiz", state: { kind: "open", closesAt: 5, answerCount: 2 } },
    );
    expect(next.quiz).toEqual({ kind: "open", closesAt: 5, answerCount: 2 });
    expect(next.comments).toHaveLength(1);
  });

  it("history は一覧を置き換え、新しい順 (seq の降順) に並べる", () => {
    const next = applyControlEvent(
      { ...initialControlState, comments: [comment(9)] },
      { type: "history", comments: [comment(1), comment(3), comment(2)] },
    );
    expect(next.comments.map((c) => c.seq)).toEqual([3, 2, 1]);
  });

  it("history が空なら一覧も空になる (削除や終了の後)", () => {
    const next = applyControlEvent(
      { ...initialControlState, comments: [comment(1)] },
      { type: "history", comments: [] },
    );
    expect(next.comments).toEqual([]);
  });

  it("comment は新しい順に足し、同じ id の再送で重複しない", () => {
    const first = applyControlEvent(initialControlState, { type: "comment", comment: comment(1) });
    const second = applyControlEvent(first, { type: "comment", comment: comment(2) });
    expect(second.comments.map((c) => c.body)).toEqual(["コメント 2", "コメント 1"]);
    const again = applyControlEvent(second, { type: "comment", comment: comment(2) });
    expect(again.comments).toHaveLength(2);
  });

  it("入力の状態を変えない", () => {
    const state: ControlState = { ...initialControlState, comments: [comment(1)] };
    applyControlEvent(state, { type: "comment", comment: comment(2) });
    expect(state.comments).toHaveLength(1);
  });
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
