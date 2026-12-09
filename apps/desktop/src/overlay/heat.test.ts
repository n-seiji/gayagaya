import { describe, expect, it } from "vitest";
import { advanceHeat, createHeatState, type HeatState } from "./heat";

// しきい値は設計書 8.7 の値 (窓 10 秒、コメント 1 点、リアクション 0.2 点、入る 15、終わる 8) をそのまま使う。

const comment = { weight: 1 } as const;
const reaction = { weight: 0.2 } as const;

/** コメントを step ミリ秒おきに count 件足し、最後の結果を返す。 */
const addComments = (state: HeatState, count: number, startAt: number, step = 100) => {
  let result = advanceHeat(state, { ...comment, at: startAt }, startAt);
  for (let i = 1; i < count; i += 1) {
    const at = startAt + i * step;
    result = advanceHeat(result.state, { ...comment, at }, at);
  }
  return result;
};

describe("advanceHeat", () => {
  it("コメント 1 点とリアクション 0.2 点の合計が 15 に届くと FEVER になる", () => {
    const comments = addComments(createHeatState(), 14, 0);
    const reactions = (count: number) => {
      let result = comments;
      for (let i = 0; i < count; i += 1) {
        result = advanceHeat(result.state, { ...reaction, at: 1400 + i }, 1400 + i);
      }
      return result;
    };
    // 14 + 0.2 × 4 = 14.8 は届かず、14 + 0.2 × 5 = 15 で入る。
    expect(reactions(4).state.phase).toBe("calm");
    expect(reactions(5).state.phase).toBe("fever");
  });

  it("得点が 15 に届いた時点で FEVER に入り、そのとき 1 回だけ entered になる", () => {
    const before = addComments(createHeatState(), 14, 0);
    expect(before).toMatchObject({ entered: false });
    const entering = advanceHeat(before.state, { ...comment, at: 1400 }, 1400);
    expect(entering).toMatchObject({ entered: true, left: false });
    expect(entering.state.phase).toBe("fever");
    const staying = advanceHeat(entering.state, { ...comment, at: 1500 }, 1500);
    expect(staying.entered).toBe(false);
    expect(staying.state.phase).toBe("fever");
  });

  it("リアクションの積み重ねでも FEVER に入れる", () => {
    let result = addComments(createHeatState(), 10, 0);
    for (let i = 0; i < 25; i += 1) {
      result = advanceHeat(result.state, { ...reaction, at: 1000 + i * 10 }, 1000 + i * 10);
    }
    expect(result.state.phase).toBe("fever");
  });

  it("FEVER は得点が 8 を下回るまで続き (ヒステリシス)、下回った時点で 1 回だけ left になる", () => {
    const fever = addComments(createHeatState(), 15, 0).state;
    // 15 点は 0〜1400 の 15 件。窓が進むにつれて古い順に落ちる。
    const held = advanceHeat(fever, null, 10_000 + 600);
    // 600 以降の 9 件 (600〜1400) が残る = 9 点。
    expect(held).toMatchObject({ left: false });
    expect(held.state.phase).toBe("fever");
    // 8 点ちょうどは「下回った」ではないので続く。7 点で終わる。
    expect(advanceHeat(held.state, null, 10_000 + 700)).toMatchObject({ left: false });
    const left = advanceHeat(held.state, null, 10_000 + 800);
    expect(left).toMatchObject({ left: true, entered: false });
    expect(left.state.phase).toBe("calm");
    expect(advanceHeat(left.state, null, 20_000).left).toBe(false);
  });

  it("入る値と終わる値の間では、calm のままなら入らず fever のままなら終わらない", () => {
    // 10 点: 入る値 (15) には届かず、終わる値 (8) は下回らない。
    const calm = addComments(createHeatState(), 10, 0);
    expect(calm.state.phase).toBe("calm");
    const fever = addComments(createHeatState(), 15, 0).state;
    const middle = advanceHeat(fever, null, 10_000 + 500);
    expect(middle.state.phase).toBe("fever");
  });

  it("窓の外の出来事は捨てて、状態が増え続けない", () => {
    const state = addComments(createHeatState(), 5, 0).state;
    const result = advanceHeat(state, null, 60_000);
    expect(result.state.events).toEqual([]);
  });

  it("入力の状態を書き換えない", () => {
    const state = addComments(createHeatState(), 15, 0).state;
    const snapshot = structuredClone(state);
    advanceHeat(state, { ...comment, at: 20_000 }, 20_000);
    expect(state).toEqual(snapshot);
  });

  it("壊れた入力でも投げず、得点に数えない", () => {
    const result = advanceHeat(
      createHeatState(),
      { weight: Number.NaN, at: Number.NaN },
      Number.NaN,
    );
    expect(result.state.phase).toBe("calm");
  });
});
