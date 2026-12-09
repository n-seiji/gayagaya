/** 動きを減らす設定か。コメントは流し続けるが、飾りの動き (脈打ち、行き過ぎ、揺れ) はこれで省く。 */
export const prefersReducedMotion = (): boolean =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
