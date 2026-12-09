import { DIRECTION_SHAPES, flowDurationMs } from "@gayagaya/shared";
import { element, prefersReducedMotion } from "./dom";
import { crossingEndpoints, pathPoints } from "./flowPath";
import type { FlowSettings } from "./settings";
import { PREVIEW_PLACEHOLDER } from "./texts";

const PREVIEW_STEPS = 24;
const PREVIEW_AMPLITUDE = 14;
/** 文字が見えなくなってから次の周回に入るまでの間を、周期のこの割合だけ置く。 */
const HOLD_RATIO = 0.12;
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

/** 選んだ向きと速度で文字が流れる様子を、小さな帯に繰り返し見せる。 */
export const createFlowPreview = (initial: FlowSettings): FlowPreview => {
  const strip = element("div", "flow-preview");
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
    animation = label.animate(keyframesFor(flow, box, item), {
      duration: flowDurationMs(flow.flowSpeed) / (1 - HOLD_RATIO),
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
      label.textContent = text.split("\n")[0]?.trim() || PREVIEW_PLACEHOLDER;
      window.clearTimeout(restartTimer);
      restartTimer = window.setTimeout(restart, TEXT_RESTART_DELAY_MS);
    },
    setColor: (color) => {
      if (color) strip.style.setProperty("--preview-color", color);
      else strip.style.removeProperty("--preview-color");
    },
  };
};
