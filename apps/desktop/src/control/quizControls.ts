import type { QuizState, RoomState } from "../shared/types";

export type QuizControls = Readonly<{
  /** ルームが生きているあいだだけ、パネルを出す。 */
  visible: boolean;
  canStart: boolean;
  canClose: boolean;
  canShowFinal: boolean;
  canHide: boolean;
  /** 使えないボタンがある理由。無ければ null。 */
  hint: string | null;
}>;

const DISCONNECTED_HINT = "Quizzes can start once the room is connected.";

/** ルームとクイズの状態から、ボタンの使える・使えないを決める。 */
export const quizControls = (room: RoomState | null, quiz: QuizState): QuizControls => {
  const live =
    room?.kind === "connecting" || room?.kind === "connected" || room?.kind === "disconnected";
  if (!live) {
    return {
      visible: false,
      canStart: false,
      canClose: false,
      canShowFinal: false,
      canHide: false,
      hint: null,
    };
  }
  const connected = room.kind === "connected";
  const open = quiz.kind === "open";
  return {
    visible: true,
    canStart: connected && !open,
    canClose: open,
    canShowFinal: !open,
    canHide: quiz.kind === "revealed" || quiz.kind === "ranking",
    hint: connected ? null : DISCONNECTED_HINT,
  };
};

/** 締め切りまでの残りを、切り上げた秒数で。 */
export const countdownSeconds = (closesAt: number, now: number): number =>
  Math.max(0, Math.ceil((closesAt - now) / 1000));
