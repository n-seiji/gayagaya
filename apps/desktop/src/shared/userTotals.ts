import type { Comment } from "@gayagaya/shared";
import type { RankingEntry } from "./types";

export type UserTotal = Readonly<{ id: string; name: string; total: number }>;

/**
 * ユーザーごとのスパチャ合計。多い順で、同額なら ID 順。名前は一番新しいコメントのものを使う。
 * 操作窓の一覧と、オーバーレイの金額ランキングが同じ数字を出すよう、ここ 1 か所で計算する。
 */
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

/** スパチャ合計の上位。0 の人は載せない。同額は同順位で、次の順位は人数ぶん飛ぶ (クイズの順位と同じ)。 */
export const rankTippers = (
  comments: readonly Comment[],
  limit: number,
): readonly RankingEntry[] => {
  const tippers = userTotals(comments).filter(({ total }) => total > 0);
  return tippers.slice(0, limit).map(({ name, total }) => ({
    name,
    score: total,
    rank: 1 + tippers.filter((other) => other.total > total).length,
  }));
};
