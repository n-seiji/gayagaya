import { leastUsedSlot, withSlotReleased, withSlotUsed } from "./centerSlot";
import { prefersReducedMotion } from "./motion";

const ENTER_EASING = "cubic-bezier(0.2, 0.9, 0.3, 1)";
/** 2 つ以上が重なったときの縦のずらし (vh)。中央 → 下 → 上の順に空いた位置へ置く。 */
const SLOT_OFFSETS_VH = [0, 24, -24] as const;
// 4 つ目以降は枠が足りないので、使われている数が最も少ない枠に重ねる。
let slotCounts: readonly number[] = SLOT_OFFSETS_VH.map(() => 0);

const claimSlot = (): number => {
  const slot = leastUsedSlot(slotCounts);
  slotCounts = withSlotUsed(slotCounts, slot);
  return slot;
};

// 勢いよく出て、少し傾きながら落ち着く。動きを減らす設定では出入りの透明度だけにする。
const keyframes = (reduced: boolean): Keyframe[] =>
  reduced
    ? [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }]
    : [
        { transform: "scale(0.4) rotate(-12deg)", opacity: 0 },
        { transform: "scale(1.25) rotate(4deg)", opacity: 1, offset: 0.14 },
        { transform: "scale(0.95) rotate(-2deg)", opacity: 1, offset: 0.24 },
        { transform: "scale(1) rotate(0deg)", opacity: 1, offset: 0.3 },
        { transform: "scale(1) rotate(0deg)", opacity: 1, offset: 0.85 },
        { transform: "scale(1) rotate(0deg)", opacity: 0 },
      ];

/** 中央表示 (設計書 8.5 の全部盛りと 8.6 の合計の節目、8.7 の弾幕と FEVER で使う)。 */
export const playCenterText = (
  stage: HTMLElement,
  text: string,
  durationMs: number,
  textClass = "effect-jumbo-text",
): void => {
  const slot = claimSlot();
  const layer = document.createElement("div");
  layer.className = "effect-center";
  layer.style.translate = `0 ${SLOT_OFFSETS_VH[slot] ?? 0}vh`;
  layer.setAttribute("aria-hidden", "true");
  const node = document.createElement("span");
  node.className = textClass;
  node.textContent = text;
  layer.appendChild(node);
  stage.appendChild(layer);
  setTimeout(() => {
    layer.remove();
    slotCounts = withSlotReleased(slotCounts, slot);
  }, durationMs);
  node.animate(keyframes(prefersReducedMotion()), {
    duration: durationMs,
    easing: ENTER_EASING,
    fill: "backwards",
  });
};
