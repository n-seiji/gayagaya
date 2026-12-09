import type { ReactionId } from "@gayagaya/shared";

export type ReactionCounts = Partial<Record<ReactionId, number>>;

export type ReactionBatch = Readonly<{
  /** 1 回押された分を数える。合計の上限に達していたら捨てて false を返す (持ち越さない)。 */
  add: (id: ReactionId) => boolean;
  /** ここまでの回数を取り出して空に戻す。押されていなければ undefined。 */
  drain: () => ReactionCounts | undefined;
}>;

/** 1 秒ぶんのリアクションを種類ごとに数える (設計書 4.5)。 */
export const createReactionBatch = (limit: number): ReactionBatch => {
  const counts = new Map<ReactionId, number>();
  let total = 0;
  return {
    add: (id) => {
      if (total >= limit) return false;
      counts.set(id, (counts.get(id) ?? 0) + 1);
      total += 1;
      return true;
    },
    drain: () => {
      if (total === 0) return undefined;
      const drained: ReactionCounts = Object.fromEntries(counts);
      counts.clear();
      total = 0;
      return drained;
    },
  };
};
