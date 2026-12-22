import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ControlEvent, PreparedQuiz } from "../shared/types";
import { PreparedQuizzes } from "./preparedQuizzes";
import type { QuizListStore } from "./quizListStore";
import { UserFacingError } from "./userFacingError";
import { mainDictionaries } from "./texts";

const input = (question: string) => ({
  question,
  choices: ["1", "2", "3", "4"],
  correct: "B" as const,
});

let saved: readonly PreparedQuiz[];
let loadResult: () => Promise<readonly PreparedQuiz[]>;
let saveFails: boolean;
let saveCount: number;
let saveGate: Promise<void> | undefined;
let saveStarted: (() => void) | undefined;
let events: ControlEvent[];
let ids: number;
let quizzes: PreparedQuizzes;

const store: QuizListStore = {
  load: () => loadResult(),
  save: async (list) => {
    saveCount += 1;
    saveStarted?.();
    await saveGate;
    if (saveFails) throw new Error("disk full");
    saved = list;
  },
};

const lastList = () => {
  const last = events.filter((e) => e.type === "quiz-list").at(-1);
  if (last?.type !== "quiz-list") throw new Error("quiz-list が出ていない");
  return last;
};
const questions = () => lastList().quizzes.map((q) => q.question);

beforeEach(() => {
  saved = [];
  loadResult = async () => [];
  saveFails = false;
  saveCount = 0;
  saveGate = undefined;
  saveStarted = undefined;
  events = [];
  ids = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
  quizzes = new PreparedQuizzes({
    store,
    texts: mainDictionaries.en,
    emitControl: (e) => events.push(e),
    newId: () => `id-${(ids += 1)}`,
  });
});

describe("PreparedQuizzes", () => {
  it("読み込んだ一覧を、操作窓に送る形で返す", async () => {
    const existing: PreparedQuiz = { id: "x", ...input("既存"), seconds: 30 };
    loadResult = async () => [existing];
    await quizzes.load();
    expect(quizzes.controlEvent()).toEqual({
      type: "quiz-list",
      quizzes: [existing],
      askedIds: [],
    });
  });

  it("問題を足すと、ID を付けて保存し、一覧を送る", async () => {
    expect(await quizzes.save(input("一問目"))).toEqual({ ok: true });
    expect(saved).toEqual([{ id: "id-1", ...input("一問目"), seconds: 30 }]);
    expect(questions()).toEqual(["一問目"]);
  });

  it("秒数を付けて保存すると、その秒数を持つ。付けなければ 30 秒", async () => {
    await quizzes.save({ ...input("a"), seconds: 45 });
    await quizzes.save(input("b"));
    expect(saved.map((q) => q.seconds)).toEqual([45, 30]);
    expect((await quizzes.save({ ...input("c"), seconds: 3 })).ok).toBe(false);
    expect(saved).toHaveLength(2);
  });

  it("ID を付けて送ると、その問題を上書きする。無い ID は断る", async () => {
    await quizzes.save(input("一問目"));
    await quizzes.save({ ...input("直した"), id: "id-1" });
    expect(questions()).toEqual(["直した"]);
    const result = await quizzes.save({ ...input("幽霊"), id: "nope" });
    expect(result.ok).toBe(false);
    expect(questions()).toEqual(["直した"]);
  });

  it("検証に落ちた入力は保存せず、理由を返す", async () => {
    expect(await quizzes.save({ ...input("  "), correct: "B" })).toEqual({
      ok: false,
      message: "Enter the question.",
    });
    expect((await quizzes.save(null)).ok).toBe(false);
    expect((await quizzes.save({ ...input("q"), id: 5 })).ok).toBe(false);
    expect(saved).toEqual([]);
  });

  it("問題を消す。無い ID は何もしない", async () => {
    await quizzes.save(input("a"));
    await quizzes.save(input("b"));
    await quizzes.remove("id-1");
    expect(questions()).toEqual(["b"]);
    events = [];
    await quizzes.remove("nope");
    expect(events).toEqual([]);
  });

  it("並べ替える。整数ではない位置は断る", async () => {
    for (const q of ["a", "b", "c"]) await quizzes.save(input(q));
    await quizzes.move("id-3", 0);
    expect(questions()).toEqual(["c", "a", "b"]);
    expect(saved.map((q) => q.question)).toEqual(["c", "a", "b"]);
    await expect(quizzes.move("id-3", 1.5)).rejects.toThrow();
    await expect(quizzes.move("id-3", "0")).rejects.toThrow();
    expect(questions()).toEqual(["c", "a", "b"]);
  });

  it("保存に失敗したら、一覧は変えずにエラーにする", async () => {
    await quizzes.save(input("a"));
    saveFails = true;
    await expect(quizzes.save(input("b"))).rejects.toThrow("disk full");
    expect(questions()).toEqual(["a"]);
  });

  it("続けて呼んでも、1 つずつ順に保存する (前の結果の上に積む)", async () => {
    await Promise.all(["a", "b", "c"].map((q) => quizzes.save(input(q))));
    expect(questions()).toEqual(["a", "b", "c"]);
    expect(saved).toHaveLength(3);
  });

  describe("全問の秒数をまとめて変える", () => {
    it("全部の問題の秒数を変え、並びと出した記録を保ち、保存は 1 回で済ませる", async () => {
      for (const q of ["a", "b", "c"]) await quizzes.save(input(q));
      quizzes.markAsked("id-2");
      saveCount = 0;
      expect(await quizzes.setAllSeconds(45)).toEqual({ ok: true });
      expect(saveCount).toBe(1);
      expect(saved.map((q) => [q.question, q.seconds])).toEqual([
        ["a", 45],
        ["b", 45],
        ["c", 45],
      ]);
      expect(lastList().askedIds).toEqual(["id-2"]);
    });

    it("範囲の外や整数でない値は、何も変えずに理由を返す", async () => {
      await quizzes.save(input("a"));
      saveCount = 0;
      for (const bad of [4, 61, 7.5, "30", null]) {
        expect(await quizzes.setAllSeconds(bad)).toEqual({
          ok: false,
          message: "Enter a whole number of 5 to 60 seconds.",
        });
      }
      expect(saveCount).toBe(0);
    });

    it("保存に失敗したら、一覧は変えずにエラーにする", async () => {
      await quizzes.save(input("a"));
      saveFails = true;
      await expect(quizzes.setAllSeconds(45)).rejects.toThrow("disk full");
      expect(lastList().quizzes[0]?.seconds).toBe(30);
    });
  });

  describe("まとめて取り込む", () => {
    const pasted = (...texts: readonly string[]) =>
      JSON.stringify({ quizzes: texts.map((text) => input(text)) });

    it("今の一覧の末尾に、貼った順で足し、ID を振って 1 回だけ保存する", async () => {
      await quizzes.save(input("既存"));
      saveCount = 0;
      expect(await quizzes.importQuizzes(pasted("a", "b", "c"))).toEqual({ ok: true });
      expect(saveCount).toBe(1);
      expect(saved.map((q) => q.seconds)).toEqual([30, 30, 30, 30]);
      expect(saved.map((q) => [q.id, q.question])).toEqual([
        ["id-1", "既存"],
        ["id-2", "a"],
        ["id-3", "b"],
        ["id-4", "c"],
      ]);
      expect(questions()).toEqual(["既存", "a", "b", "c"]);
    });

    it("1 問でも不正な場合、何も足さず、番号つきの理由を返す", async () => {
      await quizzes.save(input("既存"));
      const text = JSON.stringify({ quizzes: [input("a"), { ...input("b"), correct: "Z" }] });
      expect(await quizzes.importQuizzes(text)).toEqual({
        ok: false,
        message: "Question 2: Pick the correct choice.",
      });
      expect(questions()).toEqual(["既存"]);
      expect(saved).toHaveLength(1);
    });

    it("文字列でない値が来た場合、何も足さず断る", async () => {
      expect((await quizzes.importQuizzes(null)).ok).toBe(false);
      expect((await quizzes.importQuizzes({ quizzes: [input("a")] })).ok).toBe(false);
      expect(saved).toEqual([]);
    });

    it("保存に失敗した場合、一覧は変えずにエラーにする", async () => {
      await quizzes.save(input("既存"));
      saveFails = true;
      await expect(quizzes.importQuizzes(pasted("a"))).rejects.toThrow("disk full");
      expect(questions()).toEqual(["既存"]);
    });

    it("保存済みの一覧を読めていない場合、その理由で断る", async () => {
      loadResult = async () => {
        throw new UserFacingError("壊れている");
      };
      await quizzes.load();
      expect(await quizzes.importQuizzes(pasted("a"))).toEqual({
        ok: false,
        message: "壊れている",
      });
      expect(saved).toEqual([]);
    });

    it("出した問題の記録は、取り込んでも消えない", async () => {
      await quizzes.save(input("既存"));
      quizzes.markAsked("id-1");
      await quizzes.importQuizzes(pasted("a"));
      expect(lastList().askedIds).toEqual(["id-1"]);
    });
  });

  describe("出した問題", () => {
    beforeEach(async () => {
      for (const q of ["a", "b"]) await quizzes.save(input(q));
    });

    it("出した ID を、出した順に覚える。同じ問題をもう一度出したら、最後に回す", () => {
      quizzes.markAsked("id-2");
      quizzes.markAsked("id-1");
      quizzes.markAsked("id-2");
      expect(lastList().askedIds).toEqual(["id-1", "id-2"]);
    });

    it("clearAsked で消す。何も無ければイベントを出さない", () => {
      quizzes.markAsked("id-1");
      quizzes.clearAsked();
      expect(lastList().askedIds).toEqual([]);
      events = [];
      quizzes.clearAsked();
      expect(events).toEqual([]);
    });

    it("問題を消したら、出した記録からも外す", async () => {
      quizzes.markAsked("id-1");
      await quizzes.remove("id-1");
      expect(lastList().askedIds).toEqual([]);
    });
  });

  describe("保存の待ち中に出した記録が変わったとき", () => {
    beforeEach(async () => {
      for (const q of ["a", "b"]) await quizzes.save(input(q));
    });

    /** 保存が始まって止まるまで待ってから返す。`release` で保存が済む。 */
    const hold = (start: () => Promise<unknown>) => {
      let release: () => void = () => {};
      saveGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const started = new Promise<void>((resolve) => {
        saveStarted = resolve;
      });
      const pending = start();
      return { release, pending, started };
    };

    it("待ち中に出した問題を、保存が済んでも消さない", async () => {
      const { release, pending, started } = hold(() => quizzes.save(input("c")));
      await started;
      quizzes.markAsked("id-2");
      release();
      await pending;
      expect(lastList().askedIds).toEqual(["id-2"]);
    });

    it("待ち中に clearAsked したら、保存が済んでも戻さない", async () => {
      quizzes.markAsked("id-1");
      const { release, pending, started } = hold(() => quizzes.save(input("c")));
      await started;
      quizzes.clearAsked();
      release();
      await pending;
      expect(lastList().askedIds).toEqual([]);
    });
  });

  describe("壊れた保存ファイル", () => {
    beforeEach(async () => {
      loadResult = async () => {
        throw new UserFacingError("The saved quiz list is damaged.");
      };
      await quizzes.load();
    });

    it("一覧は空で始め、失敗の理由を持っておく", () => {
      expect(quizzes.controlEvent()).toMatchObject({ quizzes: [] });
      expect(quizzes.loadFailure()).toBe("The saved quiz list is damaged.");
    });

    it("問題を足そうとしたら、ファイルを上書きせずに理由を返す", async () => {
      expect(await quizzes.save(input("a"))).toEqual({
        ok: false,
        message: "The saved quiz list is damaged.",
      });
      expect(saved).toEqual([]);
    });
  });

  it("読み込みに失敗した原因が想定外のエラーなら、画面には詳細を出さない", async () => {
    loadResult = async () => {
      throw new Error("EACCES: /secret/path");
    };
    await quizzes.load();
    expect(quizzes.loadFailure()).toBe("Couldn't read the saved quiz list.");
  });
});
