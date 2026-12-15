import { COMBO_TRIGGER_COUNT, REACTIONS, type ReactionId } from "@gayagaya/shared";
import type { ComboGauge } from "./combo";
import { prefersReducedMotion } from "./motion";

const ROW_ENTER_MS = 260;
const ROW_EXIT_MS = 220;
const ROW_SLIDE_PX = 24;
const PULSE_MS = 420;
const PULSE_SCALE = 1.07;
/** 発動まであとわずかで行を脈打たせ始める割合。 */
const NEAR_TRIGGER_RATIO = 0.8;

type Row = Readonly<{
  element: HTMLElement;
  label: HTMLElement;
}>;

type RowState = Readonly<{ row: Row; count: number; pulse: Animation | null }>;

const buildRow = (): Row => {
  const element = document.createElement("div");
  element.className = "combo-gauge-row";
  const label = document.createElement("span");
  element.append(label);
  return { element, label };
};

const startPulse = (row: Row): Animation =>
  row.element.animate([{ transform: "scale(1)" }, { transform: `scale(${PULSE_SCALE})` }], {
    duration: PULSE_MS,
    easing: "ease-in-out",
    direction: "alternate",
    iterations: Infinity,
  });

export const createGaugeLayer = (
  stage: HTMLElement,
): { render(gauges: readonly ComboGauge[]): void } => {
  const gaugeBox = document.createElement("div");
  gaugeBox.className = "combo-gauges";
  gaugeBox.style.display = "none";
  stage.append(gaugeBox);
  // 種類ごとに 1 行を持ち回し、文字だけを書き換える (作り直すと脈打ちが途切れる)。
  const rows = new Map<ReactionId, RowState>();

  const addRow = (): RowState => {
    const row = buildRow();
    gaugeBox.append(row.element);
    gaugeBox.style.display = "flex";
    if (!prefersReducedMotion()) {
      row.element.animate(
        [
          { opacity: 0, transform: `translateX(${ROW_SLIDE_PX}px)` },
          { opacity: 1, transform: "translateX(0)" },
        ],
        { duration: ROW_ENTER_MS, easing: "ease-out" },
      );
    }
    return { row, count: -1, pulse: null };
  };

  const removeRow = (state: RowState): void => {
    state.pulse?.cancel();
    const exit = state.row.element.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: ROW_EXIT_MS,
      fill: "forwards",
    });
    exit.onfinish = () => {
      state.row.element.remove();
      if (gaugeBox.childElementCount === 0) gaugeBox.style.display = "none";
    };
  };

  const updateRow = (gauge: ComboGauge, state: RowState): RowState => {
    // 毎回の再計算で値が変わらないときは何もしない (アニメーションを足し続けない)。
    if (state.count === gauge.count) return state;
    const emoji = REACTIONS.find((reaction) => reaction.id === gauge.reaction)?.emoji ?? "•";
    state.row.label.textContent = `${emoji} ×${gauge.count}`;
    const near = gauge.count >= COMBO_TRIGGER_COUNT * NEAR_TRIGGER_RATIO && !prefersReducedMotion();
    if (!near) state.pulse?.cancel();
    const pulse = near ? (state.pulse ?? startPulse(state.row)) : null;
    return { row: state.row, count: gauge.count, pulse };
  };

  const render = (gauges: readonly ComboGauge[]): void => {
    const present = new Set(gauges.map((gauge) => gauge.reaction));
    for (const [reaction, state] of rows) {
      if (present.has(reaction)) continue;
      rows.delete(reaction);
      removeRow(state);
    }
    for (const gauge of gauges) {
      const current = rows.get(gauge.reaction) ?? addRow();
      rows.set(gauge.reaction, updateRow(gauge, current));
    }
  };

  return { render };
};
