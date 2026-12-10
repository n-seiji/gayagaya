import { DIRECTION_SHAPES, codePointLength, flowDurationMs } from "@gayagaya/shared";
import { element, prefersReducedMotion } from "./dom";
import { crossingEndpoints, pathPoints } from "./flowPath";
import type { FlowSettings } from "./settings";
import { PREVIEW_PLACEHOLDER } from "./texts";

const PREVIEW_STEPS = 24;
const PREVIEW_AMPLITUDE = 14;
/** 文字が見えなくなってから次の周回に入るまでの間を、周期のこの割合だけ置く。 */
const HOLD_RATIO = 0.12;
/** 開いた時にもう画面の途中を流れているよう、周期のこの割合だけ進めた所から始める。 */
const START_PHASE = 0.3;
/**
 * 文字数ごとの大きさ。発表者の画面 (apps/desktop/src/overlay/textStyle.ts の SIZE_TIERS) と同じ区切りで、
 * 帯の大きさに合わせて縮めてある。短いほど大きく、長いものは小さい。
 */
const SIZE_TIERS: readonly Readonly<{ maxChars: number; fontSizePx: number }>[] = [
  { maxChars: 6, fontSizePx: 28 },
  { maxChars: 20, fontSizePx: 22 },
  { maxChars: 50, fontSizePx: 18 },
];
const LONGEST_SIZE_PX = 16;
/** 打ち込み中に毎回やり直すと文字がちらつくので、入力が止まってから流し直す。 */
const TEXT_RESTART_DELAY_MS = 300;

export type FlowPreview = Readonly<{
  element: HTMLElement;
  setFlow: (flow: FlowSettings) => void;
  setText: (text: string) => void;
  /** スパチャの色。通常は undefined。 */
  setColor: (color: string | undefined) => void;
}>;

const keyframesFor = (flow: FlowSettings, box: DOMRect, item: DOMRect): Keyframe[] => {
  const { from, to } = crossingEndpoints(flow.direction, box, item);
  const points = pathPoints(
    from,
    to,
    DIRECTION_SHAPES[flow.direction],
    PREVIEW_AMPLITUDE,
    PREVIEW_STEPS,
  );
  const moving = points.map((point, index): Keyframe => ({
    offset: (index / PREVIEW_STEPS) * (1 - HOLD_RATIO),
    transform: `translate(${point.x}px, ${point.y}px)`,
  }));
  const last = points.at(-1) ?? to;
  return [...moving, { offset: 1, transform: `translate(${last.x}px, ${last.y}px)` }];
};

const sizeFor = (line: string): number => {
  const length = codePointLength(line.normalize("NFKC"));
  return SIZE_TIERS.find(({ maxChars }) => length <= maxChars)?.fontSizePx ?? LONGEST_SIZE_PX;
};

/**
 * 発表者の画面を小さくした「画面」。打った文字が、選んだ向き・速度・色・大きさで流れる。
 * 何も打っていない間は、案内の文字を目立たない色で流す。
 */
export const createFlowPreview = (initial: FlowSettings): FlowPreview => {
  const strip = element("div", "flow-preview is-idle");
  strip.setAttribute("aria-hidden", "true");
  const label = element("span", "flow-preview-text", PREVIEW_PLACEHOLDER);
  strip.appendChild(label);

  let flow = initial;
  let animation: Animation | undefined;
  let restartTimer: number | undefined;

  const restart = (): void => {
    animation?.cancel();
    animation = undefined;
    label.style.transform = "";
    const box = strip.getBoundingClientRect();
    const item = label.getBoundingClientRect();
    if (box.width === 0) return;
    if (prefersReducedMotion()) {
      label.style.transform = `translate(${(box.width - item.width) / 2}px, ${(box.height - item.height) / 2}px)`;
      return;
    }
    const duration = flowDurationMs(flow.flowSpeed) / (1 - HOLD_RATIO);
    animation = label.animate(keyframesFor(flow, box, item), {
      duration,
      delay: -duration * START_PHASE,
      iterations: Number.POSITIVE_INFINITY,
    });
  };

  // 帯が画面に載った時と画面の幅が変わった時にも、経路を測り直す。
  new ResizeObserver(restart).observe(strip);

  return {
    element: strip,
    setFlow: (next) => {
      flow = next;
      restart();
    },
    setText: (text) => {
      const line = text.split("\n")[0]?.trim() ?? "";
      label.textContent = line || PREVIEW_PLACEHOLDER;
      strip.classList.toggle("is-idle", line === "");
      strip.style.setProperty("--preview-size", `${sizeFor(line)}px`);
      window.clearTimeout(restartTimer);
      restartTimer = window.setTimeout(restart, TEXT_RESTART_DELAY_MS);
    },
    setColor: (color) => {
      if (color) strip.style.setProperty("--preview-color", color);
      else strip.style.removeProperty("--preview-color");
    },
  };
};
