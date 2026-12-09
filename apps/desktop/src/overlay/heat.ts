import { FEVER_OFF_SCORE, FEVER_ON_SCORE, HEAT_WINDOW_MS } from "@nico-dou/shared";

export type HeatPhase = "calm" | "fever";

/** 盛り上がりに数える 1 件。`at` は起きた時刻 (ミリ秒)、`weight` は得点。 */
export type HeatEvent = Readonly<{ at: number; weight: number }>;

/** 盛り上がりの状態。`events` は窓の中の出来事で、古い順。 */
export type HeatState = Readonly<{ phase: HeatPhase; events: readonly HeatEvent[] }>;

export type HeatResult = Readonly<{
  state: HeatState;
  /** 今回 calm から fever に変わった。 */
  entered: boolean;
  /** 今回 fever から calm に変わった。 */
  left: boolean;
  /** 窓の中の得点の合計。 */
  score: number;
}>;

export const createHeatState = (): HeatState => ({ phase: "calm", events: [] });

const finiteOr = (value: number, fallback: number): number =>
  Number.isFinite(value) ? value : fallback;

const nextPhase = (phase: HeatPhase, score: number): HeatPhase => {
  if (phase === "calm") return score >= FEVER_ON_SCORE ? "fever" : "calm";
  return score < FEVER_OFF_SCORE ? "calm" : "fever";
};

/**
 * 出来事 1 件と現在時刻から、得点と calm / fever の切り替えを求める (設計書 8.7)。
 * 中で `Date.now()` は呼ばない。`addition` が `null` のときは時刻の経過だけを反映する
 * (FEVER が時間だけで終わる更新用)。窓の下限は含む。入力の状態は変更しない。
 */
export const advanceHeat = (
  state: HeatState,
  addition: HeatEvent | null,
  now: number,
): HeatResult => {
  const at = finiteOr(now, 0);
  const added = addition && Number.isFinite(addition.at) && Number.isFinite(addition.weight);
  const effectiveNow = added ? Math.max(at, addition.at) : at;
  const windowStart = effectiveNow - HEAT_WINDOW_MS;

  const kept = state.events.filter((event) => event.at >= windowStart);
  const events = added ? [...kept, addition].sort((a, b) => a.at - b.at) : kept;
  // 0.2 点の足し算の誤差で、15 点ちょうどが 14.999... にならないよう丸める。
  const score = Math.round(events.reduce((sum, event) => sum + event.weight, 0) * 1000) / 1000;
  const phase = nextPhase(state.phase, score);
  return {
    state: { phase, events },
    entered: state.phase === "calm" && phase === "fever",
    left: state.phase === "fever" && phase === "calm",
    score,
  };
};
