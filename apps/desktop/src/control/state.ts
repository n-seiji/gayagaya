import type { Comment, ServerEvent, User } from "@nico-dou/shared";

/**
 * 操作窓の表示状態。コメントは新しい順 (seq の降順)、
 * ユーザーはスパチャ合計金額の多い順に並べて保持する。
 * 並び替えはここに寄せ、描画側は状態の順序をそのまま使う。
 */
export type ControlState = Readonly<{
  comments: readonly Comment[];
  users: readonly User[];
}>;

export const emptyControlState: ControlState = { comments: [], users: [] };

const byNewest = (a: Comment, b: Comment): number => b.seq - a.seq;

const byTotalDesc = (a: User, b: User): number =>
  b.superchatTotal - a.superchatTotal || a.id.localeCompare(b.id);

/** サーバーイベントを適用した新しい状態を返す (元の状態は変えない)。 */
export const applyServerEvent = (state: ControlState, event: ServerEvent): ControlState => {
  switch (event.type) {
    case "snapshot":
      return {
        comments: [...event.comments].sort(byNewest),
        users: [...event.users].sort(byTotalDesc),
      };
    case "comment": {
      const rest = state.comments.filter((c) => c.id !== event.comment.id);
      return { ...state, comments: [...rest, event.comment].sort(byNewest) };
    }
    case "delete":
      return { ...state, comments: state.comments.filter((c) => c.id !== event.id) };
    case "user": {
      const rest = state.users.filter((u) => u.id !== event.user.id);
      return { ...state, users: [...rest, event.user].sort(byTotalDesc) };
    }
    default:
      // 一覧に出さない種類 (リアクション等) と未知の種類は表示状態を変えない。
      return state;
  }
};
