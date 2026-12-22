import type { ParticipantEvent, QuizChoice } from "@gayagaya/shared";

/** 結果の画面を出しておく時間 (ミリ秒)。読むには足り、次の操作の邪魔にならない長さ。タップで先に閉じられる。 */
export const QUIZ_RESULT_DISPLAY_MS = 8_000;
/**
 * 締め切りのあと、結果を待つ時間 (ミリ秒)。ホストは締め切りの約 1 秒後に結果を送る。
 * それでも届かない (ホストが落ちた、ホストの接続が切れていた) ときに、待ちの画面に居座らないためのあきらめの時間。
 */
export const QUIZ_RESULT_WAIT_MS = 10_000;

type Result = Extract<ParticipantEvent, { type: "quiz-result" }>;

/**
 * 参加者の画面のクイズの状態。時刻はすべてこの端末の時計 (`Date.now()`) での値で、
 * 締め切りは「受け取った時刻 + サーバーが数えた残り時間」から作るので、端末の時計がずれていても影響しない。
 */
export type QuizUi = Readonly<
  | { kind: "none" }
  | {
      kind: "choosing";
      quizId: string;
      choiceCount: number;
      deadlineAt: number;
      durationMs: number;
      until: number;
    }
  | {
      kind: "answered";
      quizId: string;
      choiceCount: number;
      deadlineAt: number;
      durationMs: number;
      until: number;
      choice: QuizChoice;
    }
  | { kind: "result"; quizId: string; correct: QuizChoice; you: Result["you"]; until: number }
>;

export type QuizUiAction = Readonly<
  | { type: "event"; event: ParticipantEvent }
  | { type: "answered"; choice: QuizChoice }
  | { type: "tick" }
  | { type: "dismiss" }
>;

export const initialQuizUi: QuizUi = { kind: "none" };

const waiting = (quizId: string, deadlineAt: number, durationMs: number) => ({
  quizId,
  deadlineAt,
  durationMs,
  until: deadlineAt + QUIZ_RESULT_WAIT_MS,
});

/** 状態を進める。`now` は呼び出し側が渡す (テストで時計を固定できるように)。 */
export const reduceQuizUi = (state: QuizUi, action: QuizUiAction, now: number): QuizUi => {
  switch (action.type) {
    case "event": {
      const { event } = action;
      if (event.type === "quiz-result") {
        return {
          kind: "result",
          quizId: event.quizId,
          correct: event.correct,
          you: event.you,
          until: now + QUIZ_RESULT_DISPLAY_MS,
        };
      }
      const base = waiting(event.quizId, now + event.remainingMs, event.durationMs);
      // 同じ出題の open が重ねて届いても (再接続)、答え済みなら選び直しに戻さず、締め切りだけ合わせ直す。サーバーが最新の選択肢を持っていれば、そちらを優先する。
      const known =
        state.kind === "answered" && state.quizId === event.quizId ? state.choice : null;
      const choice = event.answered ?? known;
      return choice
        ? { kind: "answered", ...base, choiceCount: event.choiceCount, choice }
        : { kind: "choosing", ...base, choiceCount: event.choiceCount };
    }
    // 締め切りまでは何度でも選び直せる。サーバーは最後の答えを持つ。
    case "answered":
      return (state.kind === "choosing" || state.kind === "answered") && now < state.deadlineAt
        ? { ...state, kind: "answered", choice: action.choice }
        : state;
    case "tick":
      return state.kind !== "none" && now >= state.until ? initialQuizUi : state;
    case "dismiss":
      return state.kind === "result" ? initialQuizUi : state;
  }
};

/** 締め切りまでの残りを、切り上げた秒数で。 */
export const remainingSeconds = (deadlineAt: number, now: number): number =>
  Math.max(0, Math.ceil((deadlineAt - now) / 1000));
