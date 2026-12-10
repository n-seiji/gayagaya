import { createEgg, LANES, type EggItem, type EggReaction } from "./eggBurst";
import { element, prefersReducedMotion } from "./dom";

const KICK_MS = 340;
const KICK_UNITS = 12;
/** 大きな場面では揺れも大きくする。 */
const KICK_ESCALATED_FACTOR = 2.4;
const PULSE_MS = 520;
const KICK_EASING = "cubic-bezier(0.3, 1.6, 0.5, 1)";

/** 流れる向きは右から左。要素の幅は測らず、`translateX(-100%)` で自分の幅だけ左へ出す。 */
const FLY_KEYFRAMES: Keyframe[] = [
  { transform: "translateX(100vw)" },
  { transform: "translateX(-100%)" },
];

const spawn = (sky: HTMLElement, item: EggItem, area: DOMRect, onGone: () => void): void => {
  const word = element(
    "span",
    `egg-word egg-word--${item.mood}${item.big ? " egg-word--big" : ""}`,
    item.text,
  );
  word.style.fontSize = `${item.sizePx}px`;
  word.style.top = `${area.top + ((item.lane + 0.5) / LANES) * area.height}px`;
  sky.appendChild(word);
  const animation = word.animate(FLY_KEYFRAMES, {
    duration: item.durationMs,
    delay: item.delayMs,
    easing: "linear",
    fill: "backwards",
  });
  const gone = (): void => {
    word.remove();
    onGone();
  };
  animation.onfinish = gone;
  animation.oncancel = gone;
};

/** ジグザグの列 a は右へ、b は左へ、逆向きにぴくっと動く (流れる向きと同じ)。 */
const kick = (icon: HTMLElement, strength: number): void => {
  const shift = KICK_UNITS * strength;
  for (const [selector, sign] of [
    [".trail-a", 1],
    [".trail-b", -1],
  ] as const) {
    icon
      .querySelector(selector)
      ?.animate(
        [
          { transform: "translateX(0)" },
          { transform: `translateX(${sign * shift}px)`, offset: 0.4 },
          { transform: "translateX(0)" },
        ],
        { duration: KICK_MS, easing: KICK_EASING },
      );
  }
};

/** 動かせない設定のとき、点だけを一瞬はっきりさせる。 */
const pulse = (icon: HTMLElement): void => {
  for (const dot of icon.querySelectorAll("circle")) {
    const base = Number(dot.getAttribute("opacity") ?? 1);
    dot.animate([{ opacity: base }, { opacity: 1, offset: 0.3 }, { opacity: base }], {
      duration: PULSE_MS,
    });
  }
};

/**
 * 入口の署名 (`icon`) を触ると、署名の上の領域 (`area`) にコメントが流れる隠し演出をつなぐ。
 * 流す層は `area` の中に作り、画面ごと作り直されるときに一緒に消える。タイマーは使わず、
 * 動きが終わったとき (`onfinish`) に要素を外す。
 */
export const attachEgg = (icon: HTMLElement, area: HTMLElement): void => {
  const sky = element("div", "egg-sky");
  sky.setAttribute("aria-hidden", "true");
  area.appendChild(sky);
  const egg = createEgg({
    now: () => performance.now(),
    random: Math.random,
    reducedMotion: prefersReducedMotion,
  });
  let active = 0;

  const play = (reaction: EggReaction): void => {
    if (reaction.pulse) pulse(icon);
    if (reaction.kick) kick(icon, reaction.escalated ? KICK_ESCALATED_FACTOR : 1);
    if (reaction.items.length === 0) return;
    const bounds = area.getBoundingClientRect();
    active += reaction.items.length;
    for (const item of reaction.items) {
      spawn(sky, item, bounds, () => {
        active -= 1;
      });
    }
  };

  // 触ってもフォーカスを奪わない (入力中の欄から外れると、スマホのキーボードが閉じる)。Tab で来たときの操作は妨げない。
  icon.addEventListener("mousedown", (event) => event.preventDefault());
  // click は指・マウス・Enter/Space のどれでも来る。
  icon.addEventListener("click", () => play(egg.tap(active)));
};
