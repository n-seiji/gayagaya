import type { ParticipantEvent } from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import {
  QUIZ_RESULT_DISPLAY_MS,
  QUIZ_RESULT_WAIT_MS,
  initialQuizUi,
  remainingSeconds,
  reduceQuizUi,
  type QuizUi,
} from "./quizState";

const NOW = 1_000_000;
const QUIZ_ID = "quiz-0123456789";

const open = (
  remainingMs = 20_000,
  answered: "A" | "B" | "C" | "D" | null = null,
): ParticipantEvent => ({
  type: "quiz-open",
  quizId: QUIZ_ID,
  remainingMs,
  durationMs: 30_000,
  choiceCount: 4,
  answered,
});
const result = (you: { rank: number; streak: number } | null): ParticipantEvent => ({
  type: "quiz-result",
  quizId: QUIZ_ID,
  correct: "B",
  you,
});

const run = (start: QuizUi, ...steps: readonly Parameters<typeof reduceQuizUi>[1][]): QuizUi =>
  steps.reduce((state, action) => reduceQuizUi(state, action, NOW), start);

describe("参加者のクイズの画面の状態", () => {
  it("quiz-open で選ぶ状態になり、締め切りは受け取った時刻 + 残り時間 (端末の時計と、サーバーの時計の差を使わない)", () => {
    expect(run(initialQuizUi, { type: "event", event: open(15_000) })).toEqual({
      kind: "choosing",
      quizId: QUIZ_ID,
      choiceCount: 4,
      deadlineAt: NOW + 15_000,
      durationMs: 30_000,
      until: NOW + 15_000 + QUIZ_RESULT_WAIT_MS,
    });
  });

  it("答え済みの状態も、出題の制限時間を持つ (再接続で残りが減っても、時間の帯の基準は変わらない)", () => {
    const answered = run(initialQuizUi, { type: "event", event: open(5000, "C") });
    expect(answered).toMatchObject({ kind: "answered", durationMs: 30_000 });
  });

  it("選ぶ状態は、出題の選択肢の数を持つ (2 択ならボタンは 2 つ)", () => {
    const twoChoices = { ...open(), choiceCount: 2 };
    expect(run(initialQuizUi, { type: "event", event: twoChoices })).toMatchObject({
      kind: "choosing",
      choiceCount: 2,
    });
  });

  it("答えた状態で再接続して届いた quiz-open は、答え済みの画面にする (再読み込みしても答え直せない)", () => {
    expect(run(initialQuizUi, { type: "event", event: open(9000, "C") })).toMatchObject({
      kind: "answered",
      choice: "C",
      deadlineAt: NOW + 9000,
    });
  });

  it("答えを送ったら答え済みになり、同じ出題の quiz-open が再び届いても選び直しに戻らない", () => {
    const choosing = run(initialQuizUi, { type: "event", event: open() });
    const answered = run(choosing, { type: "answered", choice: "D" });
    expect(answered).toMatchObject({ kind: "answered", choice: "D" });
    expect(run(answered, { type: "event", event: open(5000) })).toMatchObject({
      kind: "answered",
      choice: "D",
      deadlineAt: NOW + 5000,
    });
  });

  it("答え済みでも、締め切りまでは別の選択肢を選び直せる (選択肢の数は保つ)", () => {
    const twoChoices = { ...open(), choiceCount: 2 };
    const answered = run(
      initialQuizUi,
      { type: "event", event: twoChoices },
      { type: "answered", choice: "A" },
      { type: "answered", choice: "B" },
    );
    expect(answered).toMatchObject({ kind: "answered", choice: "B", choiceCount: 2 });
  });

  it("答え済みで、再接続の quiz-open がサーバーの持つ最新の選択肢を運んできたら、それに合わせる", () => {
    const answered = run(
      initialQuizUi,
      { type: "event", event: open() },
      { type: "answered", choice: "A" },
    );
    expect(run(answered, { type: "event", event: open(5000, "C") })).toMatchObject({
      kind: "answered",
      choice: "C",
    });
  });

  it("締め切りを過ぎたあとの選び直しは無視する", () => {
    const answered = run(
      initialQuizUi,
      { type: "event", event: open(1000) },
      { type: "answered", choice: "A" },
    );
    const late = reduceQuizUi(answered, { type: "answered", choice: "B" }, NOW + 1000);
    expect(late).toMatchObject({ kind: "answered", choice: "A" });
  });

  it("選ぶ状態でないときの answered は無視する", () => {
    expect(run(initialQuizUi, { type: "answered", choice: "A" })).toEqual(initialQuizUi);
  });

  it("結果が届くと結果の画面になり、一定時間で消える。正解でなければ you は null", () => {
    const answered = run(
      initialQuizUi,
      { type: "event", event: open() },
      { type: "answered", choice: "B" },
    );
    const done = run(answered, { type: "event", event: result({ rank: 3, streak: 2 }) });
    expect(done).toEqual({
      kind: "result",
      quizId: QUIZ_ID,
      correct: "B",
      you: { rank: 3, streak: 2 },
      until: NOW + QUIZ_RESULT_DISPLAY_MS,
    });
    expect(run(answered, { type: "event", event: result(null) })).toMatchObject({ you: null });
  });

  it("途中から入った人 (state が無い) にも、結果は出す", () => {
    expect(run(initialQuizUi, { type: "event", event: result(null) }).kind).toBe("result");
  });

  it("結果は、次の出題が始まるまで、またはあとで時間で消える", () => {
    const done = run(initialQuizUi, { type: "event", event: result(null) });
    expect(reduceQuizUi(done, { type: "tick" }, NOW + QUIZ_RESULT_DISPLAY_MS - 1).kind).toBe(
      "result",
    );
    expect(reduceQuizUi(done, { type: "tick" }, NOW + QUIZ_RESULT_DISPLAY_MS)).toEqual(
      initialQuizUi,
    );
    expect(run(done, { type: "event", event: open() }).kind).toBe("choosing");
  });

  it("締め切りのあと結果が来ないまま待ちの時間が過ぎたら、あきらめて消す", () => {
    const answered = run(initialQuizUi, { type: "event", event: open(20_000) });
    const until = NOW + 20_000 + QUIZ_RESULT_WAIT_MS;
    expect(reduceQuizUi(answered, { type: "tick" }, until - 1).kind).toBe("choosing");
    expect(reduceQuizUi(answered, { type: "tick" }, until)).toEqual(initialQuizUi);
  });

  it("タップで閉じられる (結果の画面だけ)", () => {
    const done = run(initialQuizUi, { type: "event", event: result(null) });
    expect(run(done, { type: "dismiss" })).toEqual(initialQuizUi);
    const choosing = run(initialQuizUi, { type: "event", event: open() });
    expect(run(choosing, { type: "dismiss" })).toEqual(choosing);
  });
});

describe("残り秒数", () => {
  it("切り上げて数え、締め切りを過ぎたら 0", () => {
    expect(remainingSeconds(NOW + 20_000, NOW)).toBe(20);
    expect(remainingSeconds(NOW + 1, NOW)).toBe(1);
    expect(remainingSeconds(NOW, NOW)).toBe(0);
    expect(remainingSeconds(NOW - 5000, NOW)).toBe(0);
  });
});
