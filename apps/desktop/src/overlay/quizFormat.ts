import type { QuizChoice } from "@gayagaya/shared";

const TIMES_UP_LABEL = "Time's up!";

/** 選択肢ごとの人数を、いちばん多い選択肢を 1 とした割合にする。誰も選ばなければ 0。 */
export const barRatio = (count: number, counts: Readonly<Record<QuizChoice, number>>): number => {
  const max = Math.max(...Object.values(counts));
  return max === 0 ? 0 : count / max;
};

/** 締め切りまでの残りを、切り上げた秒数で。過ぎたら終わりの文。 */
export const countdownLabel = (closesAt: number, now: number): string => {
  const seconds = Math.ceil((closesAt - now) / 1000);
  return seconds > 0 ? String(seconds) : TIMES_UP_LABEL;
};

export const moreWinnersLabel = (count: number): string => `+${count} more`;
