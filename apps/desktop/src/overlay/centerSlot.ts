/** 中央表示の縦位置の枠ごとに、いま出ている文字の数から使う枠を選ぶ。 */
export const leastUsedSlot = (counts: readonly number[]): number =>
  counts.reduce((best, count, index) => (count < (counts[best] as number) ? index : best), 0);

export const withSlotUsed = (counts: readonly number[], slot: number): readonly number[] =>
  counts.map((count, index) => (index === slot ? count + 1 : count));

export const withSlotReleased = (counts: readonly number[], slot: number): readonly number[] =>
  counts.map((count, index) => (index === slot ? Math.max(0, count - 1) : count));
