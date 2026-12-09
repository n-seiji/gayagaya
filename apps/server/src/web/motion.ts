import { prefersReducedMotion } from "./dom";

const SHAKE_KEYFRAMES: Keyframe[] = [
  { transform: "translateX(0)" },
  { transform: "translateX(-6px)" },
  { transform: "translateX(5px)" },
  { transform: "translateX(-3px)" },
  { transform: "translateX(2px)" },
  { transform: "translateX(0)" },
];
const SHAKE_MS = 360;

const POP_KEYFRAMES: Keyframe[] = [
  { transform: "scale(0.9)" },
  { transform: "scale(1.07)", offset: 0.55 },
  { transform: "scale(1)" },
];
const POP_MS = 260;

const REVEAL_KEYFRAMES: Keyframe[] = [
  { opacity: 0, transform: "translateY(-4px)" },
  { opacity: 1, transform: "translateY(0)" },
];
const REVEAL_MS = 180;

const play = (el: HTMLElement, keyframes: Keyframe[], duration: number): void => {
  if (prefersReducedMotion()) return;
  el.animate(keyframes, { duration, easing: "ease-out" });
};

/** 失敗したとき、要素を小さく横に揺らす。 */
export const shake = (el: HTMLElement): void => play(el, SHAKE_KEYFRAMES, SHAKE_MS);

/** 選んだチップを、ぽんと弾ませる。 */
export const pop = (el: HTMLElement): void => play(el, POP_KEYFRAMES, POP_MS);

/** 新しく出た文を、上からすっと現す。 */
export const reveal = (el: HTMLElement): void => play(el, REVEAL_KEYFRAMES, REVEAL_MS);
