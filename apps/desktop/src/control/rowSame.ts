import type { Comment } from "@gayagaya/shared";
import type { UserTotal } from "../shared/userTotals";

/**
 * 行に描く項目が同じか。参照ではなく項目で比べるのは、履歴の送り直し (削除・再接続) で、
 * 中身が同じコメントも別のオブジェクトで届くため。ここに無い項目は行に出ないので、変わっても作り直さない。
 */
export const sameCommentRow = (a: Comment, b: Comment): boolean =>
  a.id === b.id &&
  a.body === b.body &&
  a.user.name === b.user.name &&
  a.direction === b.direction &&
  a.createdAt === b.createdAt &&
  a.superchatAmount === b.superchatAmount;

export const sameUserRow = (a: UserTotal, b: UserTotal): boolean =>
  a.id === b.id && a.name === b.name && a.total === b.total;
