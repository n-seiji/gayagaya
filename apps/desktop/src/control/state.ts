import type { Comment } from "@gayagaya/shared";
import type { ControlEvent, PreparedQuiz, QuizState, RoomState } from "../shared/types";

/**
 * 操作窓の表示状態。コメントは新しい順 (seq の降順) に保持し、
 * 並び替えはここに寄せて、描画側は状態の順序をそのまま使う。
 * `room` が null のあいだは、main からの最初の状態を待っている。
 */
export type ControlState = Readonly<{
  room: RoomState | null;
  comments: readonly Comment[];
  /** コメントの記録を開けていて、書き出せるか。 */
  exportable: boolean;
  quiz: QuizState;
  /** クイズの知らせ。次の出題を始めるまで残る。 */
  quizNotice: string | null;
  /** 用意した問題 (並び順どおり) と、そのうち出した問題の ID (出した順)。 */
  quizzes: readonly PreparedQuiz[];
  askedIds: readonly string[];
  /** クイズを進める全体のショートカットを登録できたか。main から届くまでは null。 */
  shortcutRegistered: boolean | null;
}>;

export const initialControlState: ControlState = {
  room: null,
  comments: [],
  exportable: false,
  quiz: { kind: "idle" },
  quizNotice: null,
  quizzes: [],
  askedIds: [],
  shortcutRegistered: null,
};

const byNewest = (a: Comment, b: Comment): number => b.seq - a.seq;

/** main のイベントを適用した新しい状態を返す (元の状態は変えない)。 */
export const applyControlEvent = (state: ControlState, event: ControlEvent): ControlState => {
  switch (event.type) {
    case "state":
      return { ...state, room: event.state };
    case "history":
      return {
        ...state,
        comments: [...event.comments].sort(byNewest),
        exportable: event.exportable,
      };
    case "quiz":
      return { ...state, quiz: event.state };
    case "quiz-notice":
      return { ...state, quizNotice: event.message };
    case "quiz-list":
      return { ...state, quizzes: event.quizzes, askedIds: event.askedIds };
    case "quiz-shortcut":
      return { ...state, shortcutRegistered: event.registered };
    case "comment": {
      const rest = state.comments.filter((c) => c.id !== event.comment.id);
      return { ...state, comments: [...rest, event.comment].sort(byNewest) };
    }
  }
};
