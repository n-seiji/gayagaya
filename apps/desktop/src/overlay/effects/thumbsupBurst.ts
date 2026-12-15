import { prefersReducedMotion } from "../motion";
import { REACTION_SIZE_RANGE_PX, reactionMotion } from "../reactionMotion";

/** 一度に出す 👍 の数。 */
const THUMBSUP_COUNT = 24;

/** 👍 を出し始める時刻を散らす幅 (ミリ秒)。 */
const SPREAD_MS = 1200;

/** 片付けを、一番遅い 👍 が消えた後にする余裕 (ミリ秒)。 */
const CLEANUP_MARGIN_MS = 200;

/**
 * 👍 のコンボ (設計書 8.5)。単発と同じ「うなずきながら浮かぶ」👍 を、画面の幅いっぱいに一斉に放つ。
 */
export const playThumbsupBurst = (host: HTMLElement): void => {
  const layer = document.createElement("div");
  layer.className = "effect-layer";
  layer.setAttribute("aria-hidden", "true");
  host.appendChild(layer);

  const screen = { width: host.clientWidth, height: host.clientHeight };
  const reduced = prefersReducedMotion();
  let endsAtMs = 0;
  for (let i = 0; i < THUMBSUP_COUNT; i += 1) {
    const size =
      REACTION_SIZE_RANGE_PX[0] +
      Math.random() * (REACTION_SIZE_RANGE_PX[1] - REACTION_SIZE_RANGE_PX[0]);
    const motion = reactionMotion({
      reaction: "thumbsup",
      screen,
      size,
      random: Math.random,
      reduced,
    });
    const delayMs = Math.random() * SPREAD_MS;
    endsAtMs = Math.max(endsAtMs, delayMs + motion.durationMs);

    const node = document.createElement("span");
    node.className = "reaction-emoji";
    node.textContent = "👍";
    node.style.fontSize = `${size}px`;
    node.style.left = `${motion.left}px`;
    layer.appendChild(node);
    node.animate(motion.frames, {
      duration: motion.durationMs,
      delay: delayMs,
      easing: motion.easing,
      fill: "backwards",
    });
  }
  setTimeout(() => layer.remove(), endsAtMs + CLEANUP_MARGIN_MS);
};
