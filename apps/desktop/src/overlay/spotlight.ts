import {
  HIGH_SUPERCHAT_DISPLAY_MS,
  SUPERCHATS,
  formatAmount,
  type Comment,
} from "@gayagaya/shared";
import { prefersReducedMotion } from "./motion";
import { createSpotlightQueue } from "./spotlightQueue";

const ENTER_MS = 520;
const EXIT_MS = 380;
const FADE_MS = 240;
/** 入ってくるときに行き過ぎる量 (px)。 */
const OVERSHOOT_PX = 10;
const EXIT_RISE_PX = 28;
/** 画面の外から落とし始める位置 (カード自身の高さに対する割合)。 */
const ENTER_OFFSET = "-130%";
/** 一覧にない金額のときの縁の色。 */
const FALLBACK_ACCENT = "#ffffff";

const accentFor = (amount: number): string =>
  SUPERCHATS.find((superchat) => superchat.amount === amount)?.color ?? FALLBACK_ACCENT;

const buildCard = (comment: Comment, amount: number): HTMLElement => {
  const node = document.createElement("div");
  node.className = "superchat-spotlight";
  node.setAttribute("aria-hidden", "true");
  const card = document.createElement("div");
  card.className = "superchat-spotlight-card";
  card.style.setProperty("--superchat-accent", accentFor(amount));
  const head = document.createElement("div");
  head.className = "superchat-spotlight-head";
  const money = document.createElement("span");
  money.className = "superchat-spotlight-amount";
  money.textContent = formatAmount(amount);
  const name = document.createElement("span");
  name.className = "superchat-spotlight-name";
  name.textContent = comment.user.name;
  head.append(money, name);
  const body = document.createElement("div");
  body.className = "superchat-spotlight-body";
  body.textContent = comment.body;
  card.append(head, body);
  node.append(card);
  return node;
};

const enterFrames = (reduced: boolean): Keyframe[] =>
  reduced
    ? [{ opacity: 0 }, { opacity: 1 }]
    : [
        { transform: `translateY(${ENTER_OFFSET})`, opacity: 0 },
        { transform: `translateY(${OVERSHOOT_PX}px)`, opacity: 1, offset: 0.65 },
        { transform: "translateY(0)", opacity: 1 },
      ];

const exitFrames = (reduced: boolean): Keyframe[] =>
  reduced
    ? [{ opacity: 1 }, { opacity: 0 }]
    : [
        { transform: "translateY(0)", opacity: 1 },
        { transform: `translateY(-${EXIT_RISE_PX}px)`, opacity: 0 },
      ];

// 高額スパチャの上部表示 (設計書 8.6)。同時に 1 件だけ出し、重なったら順番に出す。
// `onShow` は、空いている上部にカードが出る瞬間にだけ呼ぶ (順番待ちを経て出たカードでは呼ばない)。
// 続けて届く高額スパチャで、5 秒おきに効果音を鳴らし続けさせないため (設計書 8.9)。
export const createSpotlightLayer = (
  stage: HTMLElement,
  hooks: { onShow: (amount: number) => void },
): { enqueue(comment: Comment): void } => {
  const present = (
    comment: Comment & { superchatAmount: number },
    waited: boolean,
  ): (() => void) => {
    const node = buildCard(comment, comment.superchatAmount);
    stage.appendChild(node);
    if (!waited) hooks.onShow(comment.superchatAmount);
    const reduced = prefersReducedMotion();
    node.animate(enterFrames(reduced), {
      duration: reduced ? FADE_MS : ENTER_MS,
      easing: "cubic-bezier(0.2, 0.9, 0.3, 1)",
      fill: "backwards",
    });
    // 出ている時間の最後に退場を重ねる。次は表示時間が過ぎてから出す。
    node.animate(exitFrames(reduced), {
      duration: reduced ? FADE_MS : EXIT_MS,
      delay: HIGH_SUPERCHAT_DISPLAY_MS - (reduced ? FADE_MS : EXIT_MS),
      easing: "ease-in",
      fill: "forwards",
    });
    return () => node.remove();
  };
  const queue = createSpotlightQueue(present, HIGH_SUPERCHAT_DISPLAY_MS);

  const enqueue = (comment: Comment): void => {
    if (comment.superchatAmount === null) return;
    queue.enqueue({ ...comment, superchatAmount: comment.superchatAmount });
  };

  return { enqueue };
};
