import { quizControls } from "../control/quizControls";
import { turnQuiz } from "../shared/quizList";
import type { PreparedQuiz, QuizState, RoomState } from "../shared/types";

export type QuizAdvance = Readonly<{ kind: "start"; quiz: PreparedQuiz } | { kind: "close" }>;

/**
 * 発表者が次に進めるクイズの 1 手。出題中なら今すぐ閉じて正解を出し、そうでなければ次の番の問題を出す。
 * 使えるかは操作窓のボタンと同じ `quizControls` で決める (どちらかだけが使えることを無くす)。何もできなければ null。
 * 締め切りと、発表を消すのは、タイマーが進めるので、ここには無い。
 */
export const quizAdvance = (
  room: RoomState | null,
  quiz: QuizState,
  quizzes: readonly PreparedQuiz[],
  askedIds: readonly string[],
): QuizAdvance | null => {
  const controls = quizControls(room, quiz, false);
  if (controls.canClose) return { kind: "close" };
  const next = turnQuiz(quizzes, askedIds);
  return controls.canStart && next ? { kind: "start", quiz: next } : null;
};
