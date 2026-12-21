import type { QuizState, RoomState } from "../shared/types";

export type QuizControls = Readonly<{
  canStart: boolean;
  canClose: boolean;
  canShowFinal: boolean;
  canShowTippers: boolean;
  canHide: boolean;
  /** 使えないボタンがある理由の種類 (文は画面が言語ごとに持つ)。無ければ null。 */
  hint: "disconnected" | null;
}>;

/**
 * ルームとクイズの状態と、スパチャした人がいるかから、ボタンの使える・使えないを決める。
 * 問題の用意 (追加・直す・消す・並べ替え) はルームが無くてもできるので、ここでは扱わない。
 */
export const quizControls = (
  room: RoomState | null,
  quiz: QuizState,
  hasTippers: boolean,
): QuizControls => {
  const live =
    room?.kind === "connecting" || room?.kind === "connected" || room?.kind === "disconnected";
  const connected = room?.kind === "connected";
  const open = quiz.kind === "open";
  return {
    canStart: connected && !open,
    canClose: live && open,
    canShowFinal: live && !open,
    canShowTippers: live && !open && hasTippers,
    canHide: live && (quiz.kind === "revealed" || quiz.kind === "ranking"),
    hint: connected ? null : "disconnected",
  };
};

/** 締め切りまでの残りを、切り上げた秒数で。 */
export const countdownSeconds = (closesAt: number, now: number): number =>
  Math.max(0, Math.ceil((closesAt - now) / 1000));
