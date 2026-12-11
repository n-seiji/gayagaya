import { describe, expect, it } from "vitest";
import {
  createLimiterState,
  decideSound,
  MAX_OVERLAPPING_SOUNDS,
  MIN_GAP_MS,
  type LimiterState,
} from "./limiter";
import { SOUND_NAMES, soundDurationMs, type SoundName } from "./sounds";

/** (時刻, 音) の列を順に流して、鳴った時刻を返す。 */
const run = (triggers: readonly (readonly [number, SoundName])[]): readonly number[] => {
  let state: LimiterState = createLimiterState();
  const played: number[] = [];
  for (const [at, name] of triggers) {
    const decision = decideSound(state, name, at);
    state = decision.state;
    if (decision.play) played.push(at);
  }
  return played;
};

describe("decideSound の間隔", () => {
  it("スパチャ音は 1.5 秒未満の連続を捨てる (小さい音と大きい音は同じ枠)", () => {
    expect(MIN_GAP_MS.tip).toBeGreaterThanOrEqual(1500);
    const gap = MIN_GAP_MS.tip;
    expect(
      run([
        [0, "highTip"],
        [gap - 1, "highTipBig"],
        [gap, "highTip"],
      ]),
    ).toEqual([0, gap]);
  });

  it("違う種類は互いの間隔に影響しない", () => {
    expect(
      run([
        [0, "highTip"],
        [10, "milestone"],
        [20, "quizOpen"],
      ]),
    ).toEqual([0, 10, 20]);
  });

  it("クイズの出題・発表・順位は、続けて起きても互いに捨てない", () => {
    expect(
      run([
        [0, "quizOpen"],
        [500, "quizReveal"],
        [1000, "quizRanking"],
      ]),
    ).toEqual([0, 500, 1000]);
  });

  it("同じクイズの音は、状態が二重に届いても 1 回だけ鳴る", () => {
    for (const name of ["quizOpen", "quizReveal", "quizRanking"] as const) {
      expect(
        run([
          [0, name],
          [300, name],
        ]),
      ).toEqual([0]);
    }
  });

  it("捨てた音は溜めず、間隔は鳴らした時刻から数える", () => {
    const gap = MIN_GAP_MS.milestone;
    expect(
      run([
        [0, "milestone"],
        [gap - 1, "milestone"],
        [gap + 1, "milestone"],
      ]),
    ).toEqual([0, gap + 1]);
  });

  it("時計が戻ったら、間隔が過ぎたものとして鳴らす", () => {
    expect(
      run([
        [10_000, "fever"],
        [5_000, "fever"],
      ]),
    ).toEqual([10_000, 5_000]);
  });

  it("有限でない時刻は捨てる", () => {
    expect(run([[Number.NaN, "highTip"]])).toEqual([]);
  });

  it("どの音にも 0 より大きい間隔がある", () => {
    for (const name of SOUND_NAMES) {
      const first = decideSound(createLimiterState(), name, 0);
      expect(first.play).toBe(true);
      expect(decideSound(first.state, name, 1).play).toBe(false);
    }
  });
});

describe("decideSound の同時数", () => {
  it("同時に鳴る数が上限に達したら、別の種類も捨てる", () => {
    const names: SoundName[] = ["highTip", "barrage", "fever", "milestone"];
    expect(MAX_OVERLAPPING_SOUNDS).toBe(3);
    expect(run(names.map((name, i) => [i * 10, name] as const))).toEqual([0, 10, 20]);
  });

  it("鳴り終わった分は数えない", () => {
    const after =
      Math.max(...["highTip", "barrage", "fever"].map((n) => soundDurationMs(n as SoundName))) +
      100;
    expect(
      run([
        [0, "highTip"],
        [10, "barrage"],
        [20, "fever"],
        [after, "milestone"],
      ]),
    ).toEqual([0, 10, 20, after]);
  });

  it("捨てた入力の状態は変わらない", () => {
    const first = decideSound(createLimiterState(), "highTip", 0);
    const dropped = decideSound(first.state, "highTip", 1);
    expect(dropped.state).toBe(first.state);
  });
});
