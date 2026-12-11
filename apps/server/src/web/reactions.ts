import {
  MAX_REACTIONS_PER_REQUEST,
  REACTIONS,
  REACTION_SEND_INTERVAL_MS,
  type Reaction,
} from "@gayagaya/shared";
import { element, prefersReducedMotion } from "./dom";
import type { ParticipantSocket } from "./participantSocket";
import { createReactionBatch } from "./reactionBatch";
import { REACTION_FULL_HINT } from "./texts";

const VIBRATE_MS = 10;
const FULL_HINT_MS = 900;

const PRESS_KEYFRAMES: Keyframe[] = [
  { transform: "scale(0.8)" },
  { transform: "scale(1.22)", offset: 0.45 },
  { transform: "scale(0.96)", offset: 0.75 },
  { transform: "scale(1)" },
];
const PRESS_MS = 320;

const FLOAT_MS_RANGE = { min: 700, max: 1000 } as const;
const FLOAT_RISE_PX_RANGE = { min: 64, max: 96 } as const;
const FLOAT_DRIFT_PX = 26;
const FLOAT_TILT_DEG = 24;
const FLOAT_SCALE_RANGE = { min: 1.2, max: 1.7 } as const;

type Range = Readonly<{ min: number; max: number }>;

const between = ({ min, max }: Range): number => min + Math.random() * (max - min);
const spread = (limit: number): number => (Math.random() * 2 - 1) * limit;

/** 押した絵文字を、ボタンから左右にゆらぎながら浮かせる。 */
const floatEmoji = (wrap: HTMLElement, emoji: string): void => {
  const node = element("span", "reaction-float", emoji);
  wrap.appendChild(node);
  const drift = spread(FLOAT_DRIFT_PX);
  const rise = between(FLOAT_RISE_PX_RANGE);
  const animation = node.animate(
    [
      { transform: "translate(-50%, 0px) rotate(0deg) scale(0.8)", opacity: 1 },
      {
        transform: `translate(calc(-50% + ${drift * 0.6}px), ${-rise * 0.5}px) rotate(${spread(FLOAT_TILT_DEG)}deg) scale(${between(FLOAT_SCALE_RANGE)})`,
        opacity: 1,
        offset: 0.4,
      },
      {
        transform: `translate(calc(-50% + ${drift}px), ${-rise}px) rotate(${spread(FLOAT_TILT_DEG)}deg) scale(1)`,
        opacity: 0,
      },
    ],
    { duration: between(FLOAT_MS_RANGE), easing: "ease-out" },
  );
  animation.onfinish = () => node.remove();
  animation.oncancel = () => node.remove();
};

const floatPlainEmoji = (wrap: HTMLElement, emoji: string): void => {
  const node = element("span", "reaction-float", emoji);
  wrap.appendChild(node);
  node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300 }).onfinish = () => node.remove();
};

export type ReactionBar = Readonly<{ element: HTMLElement; stop: () => void }>;

/**
 * リアクションのボタン。押された回数は 1 秒ごとにまとめて、参加者の WebSocket で送る (設計書 4.5)。
 * 接続が開いていない間は取り出さずに持ち、開いたら次の 1 秒で送る。持てるのは 1 回ぶんの上限までで、超えた分は捨てる。
 */
export const createReactionBar = (socket: ParticipantSocket): ReactionBar => {
  const bar = element("div", "reaction-bar");
  const hint = element("span", "reaction-full-hint", REACTION_FULL_HINT);
  bar.appendChild(hint);
  const batch = createReactionBatch(MAX_REACTIONS_PER_REQUEST);
  let hintTimer: number | undefined;

  const showFullHint = (): void => {
    bar.classList.add("is-full");
    window.clearTimeout(hintTimer);
    hintTimer = window.setTimeout(() => bar.classList.remove("is-full"), FULL_HINT_MS);
  };

  const press = (reaction: Reaction, wrap: HTMLElement, button: HTMLElement): void => {
    navigator.vibrate?.(VIBRATE_MS);
    if (!batch.add(reaction.id)) {
      showFullHint();
      return;
    }
    if (prefersReducedMotion()) {
      floatPlainEmoji(wrap, reaction.emoji);
      return;
    }
    button.animate(PRESS_KEYFRAMES, { duration: PRESS_MS, easing: "ease-out" });
    floatEmoji(wrap, reaction.emoji);
  };

  for (const reaction of REACTIONS) {
    const wrap = element("span", "reaction-button-wrap");
    const button = element("button", "reaction-button", reaction.emoji);
    button.type = "button";
    button.setAttribute("aria-label", reaction.meaning);
    button.addEventListener("click", () => press(reaction, wrap, button));
    wrap.appendChild(button);
    bar.appendChild(wrap);
  }

  const timer = window.setInterval(() => {
    if (!socket.isOpen()) return;
    const counts = batch.drain();
    if (counts) socket.sendReactions(counts);
  }, REACTION_SEND_INTERVAL_MS);

  return {
    element: bar,
    stop: () => {
      window.clearInterval(timer);
      window.clearTimeout(hintTimer);
    },
  };
};
