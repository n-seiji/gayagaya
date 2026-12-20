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
  quiz: QuizState;
  /** クイズの知らせ。次の出題を始めるまで残る。 */
  quizNotice: string | null;
  /** 用意した問題 (並び順どおり) と、そのうち出した問題の ID (出した順)。 */
  quizzes: readonly PreparedQuiz[];
  askedIds: readonly string[];
}>;

export const initialControlState: ControlState = {
  room: null,
  comments: [],
  quiz: { kind: "idle" },
  quizNotice: null,
  quizzes: [],
  askedIds: [],
};

const byNewest = (a: Comment, b: Comment): number => b.seq - a.seq;

/** main のイベントを適用した新しい状態を返す (元の状態は変えない)。 */
export const applyControlEvent = (state: ControlState, event: ControlEvent): ControlState => {
  switch (event.type) {
    case "state":
      return { ...state, room: event.state };
    case "history":
      return { ...state, comments: [...event.comments].sort(byNewest) };
    case "quiz":
      return { ...state, quiz: event.state };
    case "quiz-notice":
      return { ...state, quizNotice: event.message };
    case "quiz-list":
      return { ...state, quizzes: event.quizzes, askedIds: event.askedIds };
    case "comment": {
      const rest = state.comments.filter((c) => c.id !== event.comment.id);
      return { ...state, comments: [...rest, event.comment].sort(byNewest) };
    }
  }
};

export type UserTotal = Readonly<{ id: string; name: string; total: number }>;

/** ユーザーごとのスパチャ合計。多い順で、同額なら ID 順。名前は一番新しいコメントのものを使う。 */
export const userTotals = (comments: readonly Comment[]): readonly UserTotal[] => {
  const byUser = new Map<string, { name: string; seq: number; total: number }>();
  for (const comment of comments) {
    const known = byUser.get(comment.user.id);
    const newer = !known || comment.seq > known.seq;
    byUser.set(comment.user.id, {
      name: newer ? comment.user.name : (known?.name ?? comment.user.name),
      seq: newer ? comment.seq : (known?.seq ?? comment.seq),
      total: (known?.total ?? 0) + (comment.superchatAmount ?? 0),
    });
  }
  return [...byUser]
    .map(([id, { name, total }]) => ({ id, name, total }))
    .sort((a, b) => b.total - a.total || a.id.localeCompare(b.id));
};
