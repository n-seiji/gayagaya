import { describe, expect, it } from "vitest";
import type { PreparedQuiz, QuizState, RoomSession, RoomState } from "../shared/types";
import { quizAdvance } from "./quizAdvance";

const session: RoomSession = {
  roomId: "r",
  joinUrl: "https://x.test/r/r",
  expiresAt: 1,
  access: "nickname",
};
const connected: RoomState = { kind: "connected", room: session };
const quizzes: readonly PreparedQuiz[] = ["q1", "q2", "q3"].map((id) => ({
  id,
  question: `問題 ${id}`,
  choices: ["a", "b"],
  correct: "A",
  seconds: 30,
}));
const idle: QuizState = { kind: "idle" };
const open: QuizState = { kind: "open", closesAt: 1, durationMs: 30_000, answerCount: 0 };

describe("quizAdvance", () => {
  it("出題の受理を待っているあいだは、何も進めない", () => {
    expect(quizAdvance(connected, { kind: "opening" }, quizzes, ["q1"])).toBeNull();
  });

  it("何も出していなければ、最初の問題を出す", () => {
    expect(quizAdvance(connected, idle, quizzes, [])).toEqual({ kind: "start", quiz: quizzes[0] });
  });

  it("出題中なら、問題は進めず、今すぐ閉じて正解を出す", () => {
    expect(quizAdvance(connected, open, quizzes, ["q1"])).toEqual({ kind: "close" });
  });

  it.each([["revealed"], ["ranking"], ["idle"]] as const)(
    "%s のときは、出した問題の次の行を出す",
    (kind) => {
      expect(quizAdvance(connected, { kind }, quizzes, ["q1"])).toEqual({
        kind: "start",
        quiz: quizzes[1],
      });
    },
  );

  it("飛ばして出していたら、出した行のうち一覧で一番後ろの、次の行を出す (戻らない)", () => {
    expect(quizAdvance(connected, idle, quizzes, ["q2", "q1"])).toEqual({
      kind: "start",
      quiz: quizzes[2],
    });
  });

  it("最後の行まで出したら、何もしない", () => {
    expect(quizAdvance(connected, idle, quizzes, ["q1", "q2", "q3"])).toBeNull();
  });

  it("問題が無ければ、何もしない", () => {
    expect(quizAdvance(connected, idle, [], [])).toBeNull();
  });

  it("つながっていないと出題は始められないが、出題中の締め切りは操作窓と同じく使える", () => {
    const disconnected: RoomState = { kind: "disconnected", room: session };
    expect(quizAdvance(disconnected, idle, quizzes, [])).toBeNull();
    expect(quizAdvance(disconnected, open, quizzes, ["q1"])).toEqual({ kind: "close" });
  });

  it.each([
    ["ルームが無い", { kind: "no-room" } as RoomState],
    ["状態待ち", null],
  ])("%s ときは、何もしない", (_label, room) => {
    expect(quizAdvance(room, idle, quizzes, [])).toBeNull();
  });
});
