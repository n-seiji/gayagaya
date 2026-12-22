import { describe, expect, it } from "vitest";
import {
  dropIndex,
  moveQuiz,
  removeQuiz,
  trackOpenId,
  turnEndKind,
  turnQuiz,
  upsertQuiz,
} from "./quizList";
import type { PreparedQuiz } from "./types";

const quiz = (id: string, question = `問題 ${id}`): PreparedQuiz => ({
  id,
  question,
  choices: ["1", "2", "3", "4"],
  correct: "A",
  seconds: 30,
});
const ids = (list: readonly PreparedQuiz[]): string[] => list.map((q) => q.id);
const abc = [quiz("a"), quiz("b"), quiz("c")];

describe("用意した問題の一覧", () => {
  describe("upsertQuiz", () => {
    it("知らない ID は末尾に足す", () => {
      expect(ids(upsertQuiz(abc, quiz("d")))).toEqual(["a", "b", "c", "d"]);
    });

    it("知っている ID は、並び順を変えずに中身だけ置き換える", () => {
      const next = upsertQuiz(abc, quiz("b", "直した"));
      expect(ids(next)).toEqual(["a", "b", "c"]);
      expect(next[1]?.question).toBe("直した");
    });

    it("元の配列は変えない", () => {
      const before = [...abc];
      upsertQuiz(abc, quiz("d"));
      expect(abc).toEqual(before);
    });
  });

  describe("removeQuiz", () => {
    it("指した問題だけを外す", () => {
      expect(ids(removeQuiz(abc, "b"))).toEqual(["a", "c"]);
    });

    it("無い ID なら、同じ配列を返す", () => {
      expect(removeQuiz(abc, "zzz")).toBe(abc);
    });
  });

  describe("moveQuiz", () => {
    it("動かしたあとの位置を指定して並べ替える", () => {
      expect(ids(moveQuiz(abc, "a", 2))).toEqual(["b", "c", "a"]);
      expect(ids(moveQuiz(abc, "c", 0))).toEqual(["c", "a", "b"]);
      expect(ids(moveQuiz(abc, "b", 0))).toEqual(["b", "a", "c"]);
      expect(ids(moveQuiz(abc, "b", 2))).toEqual(["a", "c", "b"]);
    });

    it("範囲の外は端に丸める", () => {
      expect(ids(moveQuiz(abc, "b", -5))).toEqual(["b", "a", "c"]);
      expect(ids(moveQuiz(abc, "b", 99))).toEqual(["a", "c", "b"]);
    });

    it("動かないとき (同じ位置、無い ID) は同じ配列を返す", () => {
      expect(moveQuiz(abc, "b", 1)).toBe(abc);
      expect(moveQuiz(abc, "zzz", 0)).toBe(abc);
    });

    it("元の配列は変えない", () => {
      moveQuiz(abc, "a", 2);
      expect(ids(abc)).toEqual(["a", "b", "c"]);
    });
  });

  describe("turnEndKind", () => {
    it("全問出していたら、all-asked", () => {
      expect(turnEndKind(abc, ["a", "b", "c"])).toBe("all-asked");
      expect(turnEndKind(abc, ["c", "a", "b"])).toBe("all-asked");
    });

    it("最後の行を出しても、前の行が残っていれば、全問出したとは言わない", () => {
      expect(turnEndKind(abc, ["c"])).toBe("end-of-list");
      expect(turnEndKind(abc, ["a", "c"])).toBe("end-of-list");
    });

    it("一覧にない ID は数えない", () => {
      expect(turnEndKind(abc, ["a", "b", "zzz"])).not.toBe("all-asked");
    });
  });

  describe("turnQuiz", () => {
    it("何も出していなければ、最初の行", () => {
      expect(turnQuiz(abc, [])?.id).toBe("a");
    });

    it("出した問題のうち一番後ろの、次の行", () => {
      expect(turnQuiz(abc, ["a"])?.id).toBe("b");
      expect(turnQuiz(abc, ["a", "b"])?.id).toBe("c");
    });

    it("飛ばした行があっても戻らない。番号の大きい方を基準にする", () => {
      expect(turnQuiz(abc, ["b"])?.id).toBe("c");
      expect(turnQuiz(abc, ["c", "a"])).toBeUndefined();
    });

    it("出した順ではなく、一覧での位置で決める", () => {
      expect(turnQuiz(abc, ["b", "a"])?.id).toBe("c");
    });

    it("一覧にない ID は無視する", () => {
      expect(turnQuiz(abc, ["zzz"])?.id).toBe("a");
      expect(turnQuiz(abc, ["a", "zzz"])?.id).toBe("b");
    });

    it("最後の行を出していたら、または一覧が空なら undefined", () => {
      expect(turnQuiz(abc, ["c"])).toBeUndefined();
      expect(turnQuiz(abc, ["c", "b", "a"])).toBeUndefined();
      expect(turnQuiz([], [])).toBeUndefined();
    });
  });

  describe("trackOpenId", () => {
    it("出題中の問題を、新しく出した最後の ID で覚える", () => {
      expect(trackOpenId(undefined, [], ["a"], abc)).toBe("a");
      expect(trackOpenId("a", ["a"], ["a", "c"], abc)).toBe("c");
    });

    it("同じ問題をもう一度出しても、その問題のまま", () => {
      expect(trackOpenId("c", ["a", "c"], ["a", "c"], abc)).toBe("c");
    });

    it("出題中の問題を消されて最後の ID が前の問題に戻っても、覚えた ID を変えない", () => {
      const withoutC = abc.filter((q) => q.id !== "c");
      expect(trackOpenId("c", ["a", "c"], ["a"], withoutC)).toBe("c");
    });
  });

  describe("dropIndex", () => {
    it("行の上半分に落とせばその行の前、下半分なら後ろに入る (動かしたあとの位置)", () => {
      expect(dropIndex(abc, "a", "c", false)).toBe(1);
      expect(dropIndex(abc, "a", "c", true)).toBe(2);
      expect(dropIndex(abc, "c", "a", false)).toBe(0);
      expect(dropIndex(abc, "c", "a", true)).toBe(1);
    });

    it("自分の隣の境目に落としても、位置は変わらない", () => {
      expect(dropIndex(abc, "b", "a", true)).toBe(1);
      expect(dropIndex(abc, "b", "c", false)).toBe(1);
    });

    it("知らない ID なら null", () => {
      expect(dropIndex(abc, "zzz", "a", false)).toBeNull();
      expect(dropIndex(abc, "a", "zzz", false)).toBeNull();
    });
  });
});
