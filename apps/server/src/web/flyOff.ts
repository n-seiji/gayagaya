import type { Direction } from "@nico-dou/shared";
import { element, prefersReducedMotion } from "./dom";
import { DIRECTION_SHAPES, DIRECTION_VECTORS, pathPoints } from "./flowPath";

const FLY_MS = 760;
const FLY_STEPS = 24;
/** ジグザグとカーブの振れ幅 (px)。 */
const FLY_AMPLITUDE = 36;
/** 後半でこの割合から透明にしていく。 */
const FADE_START = 0.7;

export type FlyOffInput = Readonly<{
  text: string;
  direction: Direction;
  /** 入力欄の位置。ここから文字が飛び出す。 */
  origin: DOMRect;
  /** スパチャの色。通常のコメントは undefined。 */
  color: string | undefined;
}>;

const createGhost = (input: FlyOffInput): HTMLElement => {
  const ghost = element("div", "fly-ghost", input.text);
  if (input.color) {
    ghost.classList.add("is-superchat");
    ghost.style.setProperty("--ghost-color", input.color);
  }
  return ghost;
};

/** 送った文字を入力欄から選んだ向きへ飛ばす。画面の外へ出たら消える。 */
export const flyOff = (input: FlyOffInput): void => {
  if (prefersReducedMotion()) return;
  const ghost = createGhost(input);
  document.body.appendChild(ghost);
  const { width, height } = ghost.getBoundingClientRect();
  const vector = DIRECTION_VECTORS[input.direction];
  const from = { x: input.origin.left, y: input.origin.top };
  const to = {
    x: from.x + vector.x * (window.innerWidth + width),
    y: from.y + vector.y * (window.innerHeight + height),
  };
  const points = pathPoints(from, to, DIRECTION_SHAPES[input.direction], FLY_AMPLITUDE, FLY_STEPS);
  const keyframes = points.map((point, index): Keyframe => {
    const offset = index / FLY_STEPS;
    return {
      offset,
      transform: `translate(${point.x}px, ${point.y}px)`,
      opacity: offset < FADE_START ? 1 : 1 - (offset - FADE_START) / (1 - FADE_START),
    };
  });
  const animation = ghost.animate(keyframes, {
    duration: FLY_MS,
    easing: "cubic-bezier(0.45, 0, 0.85, 0.6)",
  });
  animation.onfinish = () => ghost.remove();
  animation.oncancel = () => ghost.remove();
};
