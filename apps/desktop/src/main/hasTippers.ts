import { userTotals } from "../shared/userTotals";
import type { ControlEvent } from "../shared/types";

/**
 * スパチャした人がいるか。コメントが届くたびに全体を数え直さないよう、届いた 1 件で増分だけを見る。
 * 削除と終了では main が `history` を送り直すので、そのときだけ全体から数え直す。
 */
export const hasTippersAfter = (previous: boolean, event: ControlEvent): boolean => {
  switch (event.type) {
    case "comment":
      return previous || (event.comment.superchatAmount ?? 0) > 0;
    case "history":
      return userTotals(event.comments).some(({ total }) => total > 0);
    default:
      return previous;
  }
};
