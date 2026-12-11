import { MAX_QUIZ_RESULTS, type QuizChoice } from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import {
  emptyScoreboard,
  rankScoreboard,
  recordAnswer,
  scoreQuiz,
  type QuizAnswer,
  type Scoreboard,
} from "./quizScoring";

const DURATION_MS = 20_000;

const answer = (userId: string, choice: QuizChoice, elapsedMs: number): QuizAnswer => ({
  userId,
  name: `name-${userId}`,
  choice,
  elapsedMs,
});

/** 答えを届いた順に集める。 */
const collect = (...answers: readonly QuizAnswer[]): ReadonlyMap<string, QuizAnswer> =>
  answers.reduce(
    (collected, next) => recordAnswer(collected, next, DURATION_MS),
    new Map<string, QuizAnswer>() as ReadonlyMap<string, QuizAnswer>,
  );

/** 出題を順に採点して、最後の結果を返す。 */
const play = (...rounds: readonly (readonly [QuizChoice, readonly QuizAnswer[]])[]) =>
  rounds.reduce(
    (previous, [correct, answers]) => scoreQuiz(previous.board, collect(...answers), correct),
    { board: emptyScoreboard } as ReturnType<typeof scoreQuiz>,
  );

describe("答えの集め方", () => {
  it("同じ人の 2 回目は無視し、最初の答えを残す", () => {
    const collected = collect(answer("a", "A", 1000), answer("a", "B", 2000));
    expect(collected.get("a")?.choice).toBe("A");
  });

  it("制限時間を過ぎた答えは無視する (ちょうどの時刻は通す)", () => {
    const collected = collect(answer("on", "A", DURATION_MS), answer("late", "A", DURATION_MS + 1));
    expect([...collected.keys()]).toEqual(["on"]);
  });

  it("渡した集まりは書き換えない", () => {
    const before = collect(answer("a", "A", 1));
    recordAnswer(before, answer("b", "B", 2), DURATION_MS);
    expect(before.size).toBe(1);
  });
});

describe("1 問の採点", () => {
  it("選択肢ごとの人数を数え、正解者を速い順に並べる", () => {
    const outcome = play([
      "B",
      [
        answer("slow", "B", 9000),
        answer("wrong", "A", 100),
        answer("fast", "B", 3000),
        answer("also-wrong", "A", 200),
      ],
    ]);
    expect(outcome.counts).toEqual({ A: 2, B: 2, C: 0, D: 0 });
    expect(outcome.correctAnswers.map((a) => a.userId)).toEqual(["fast", "slow"]);
  });

  it("誰も答えなければ、正解者もいない", () => {
    const outcome = play(["A", []]);
    expect(outcome.counts).toEqual({ A: 0, B: 0, C: 0, D: 0 });
    expect(outcome.correctAnswers).toEqual([]);
    expect(outcome.results).toEqual([]);
  });

  it("サーバーへ渡す結果は、正解者だけを速い順に載せる", () => {
    const outcome = play([
      "C",
      [answer("x", "C", 5000), answer("y", "C", 1000), answer("z", "D", 1)],
    ]);
    expect(outcome.results).toEqual([
      { userId: "y", rank: 1, streak: 1 },
      { userId: "x", rank: 2, streak: 1 },
    ]);
  });

  it("上限を超える正解者は、遅い方から結果に載せない", () => {
    const answers = Array.from({ length: MAX_QUIZ_RESULTS + 5 }, (_, i) =>
      answer(`u${i}`, "A", i + 1),
    );
    const outcome = play(["A", answers]);
    expect(outcome.results).toHaveLength(MAX_QUIZ_RESULTS);
    expect(outcome.results[0]?.userId).toBe("u0");
    expect(outcome.board.size).toBe(MAX_QUIZ_RESULTS + 5);
  });
});

describe("順位", () => {
  const ranked = (board: Scoreboard) =>
    rankScoreboard(board).map((s) => [s.userId, s.rank, s.correctCount, s.totalMs]);

  it("正解数が多い順。同じなら、正解した問題の合計の答えの時間が短い順", () => {
    const outcome = play(
      ["A", [answer("a", "A", 1000), answer("b", "A", 2000), answer("c", "A", 500)]],
      ["A", [answer("a", "A", 4000), answer("b", "A", 1000)]],
    );
    expect(ranked(outcome.board)).toEqual([
      ["b", 1, 2, 3000],
      ["a", 2, 2, 5000],
      ["c", 3, 1, 500],
    ]);
  });

  it("正解数も合計時間も同じなら順位を分け合い、次の順位は人数ぶん飛ぶ", () => {
    const outcome = play([
      "A",
      [answer("a", "A", 1000), answer("b", "A", 1000), answer("c", "A", 3000)],
    ]);
    expect(ranked(outcome.board).map(([id, rank]) => [id, rank])).toEqual([
      ["a", 1],
      ["b", 1],
      ["c", 3],
    ]);
    expect(outcome.results.map((r) => r.rank)).toEqual([1, 1, 3]);
  });

  it("間違えた問題の時間は合計に入らない", () => {
    const outcome = play(
      ["A", [answer("a", "A", 1000)]],
      ["A", [answer("a", "B", 9000)]],
      ["A", [answer("a", "A", 1000)]],
    );
    expect(ranked(outcome.board)).toEqual([["a", 1, 2, 2000]]);
  });

  it("結果の順位は、この問題を終えた時点の全体の順位", () => {
    const outcome = play(
      ["A", [answer("leader", "A", 1000)]],
      ["A", [answer("newcomer", "A", 2000)]],
    );
    expect(outcome.results).toEqual([{ userId: "newcomer", rank: 2, streak: 1 }]);
  });
});

describe("連続正解", () => {
  it("続けて正解すると増え、間違い・無回答で 0 に戻る", () => {
    const afterTwo = play(
      ["A", [answer("a", "A", 1), answer("b", "A", 2), answer("c", "A", 3)]],
      ["A", [answer("a", "A", 1), answer("b", "B", 2)]],
    );
    expect(afterTwo.results).toEqual([{ userId: "a", rank: 1, streak: 2 }]);
    expect(afterTwo.board.get("b")?.streak).toBe(0);
    expect(afterTwo.board.get("c")?.streak).toBe(0);

    const afterThree = scoreQuiz(
      afterTwo.board,
      collect(answer("a", "A", 1), answer("b", "A", 2)),
      "A",
    );
    expect(afterThree.results.map((r) => [r.userId, r.streak])).toEqual([
      ["a", 3],
      ["b", 1],
    ]);
  });

  it("途中から参加した人は、最初に正解した問題から数える", () => {
    const outcome = play(
      ["A", [answer("early", "A", 1)]],
      ["A", [answer("early", "A", 1), answer("late", "A", 2)]],
    );
    expect(outcome.results.map((r) => [r.userId, r.streak])).toEqual([
      ["early", 2],
      ["late", 1],
    ]);
  });
});

describe("採点は渡された記録を書き換えない", () => {
  it("前の成績表はそのまま残る", () => {
    const first = play(["A", [answer("a", "A", 1)]]);
    scoreQuiz(first.board, collect(answer("a", "A", 1)), "A");
    expect(first.board.get("a")?.correctCount).toBe(1);
  });
});
