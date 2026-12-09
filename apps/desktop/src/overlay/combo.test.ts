import type { ReactionId } from "@nico-dou/shared";
import { describe, expect, it } from "vitest";
import { advanceCombo, createComboState, type ComboResult, type ComboState } from "./combo";

// 受け入れ条件は設計書 8.5 と 10.1 フェーズ 8 の値 (5 秒、10 回、10 秒、3 回、
// 30 秒で 4 種類、60 秒) をそのまま使う。定数を import して期待値を組み立てない。

const add = (state: ComboState, reaction: ReactionId, at: number): ComboResult =>
  advanceCombo(state, { reaction, at }, at);

/** 同じ種類を step ミリ秒おきに count 回追加し、最後の結果を返す。 */
const addMany = (
  state: ComboState,
  reaction: ReactionId,
  count: number,
  startAt: number,
  step = 100,
): ComboResult => {
  let result = add(state, reaction, startAt);
  for (let i = 1; i < count; i += 1) {
    result = add(result.state, reaction, startAt + i * step);
  }
  return result;
};

/** 同じ種類を 10 回まとめて追加してコンボを成立させる。 */
const triggerEffect = (state: ComboState, reaction: ReactionId, at: number): ComboResult =>
  addMany(state, reaction, 10, at, 0);

describe("advanceCombo のコンボ判定", () => {
  it("5 秒間に 10 回で演出が 1 回出て、11 回目では出ない", () => {
    const nine = addMany(createComboState(), "clap", 9, 0);
    expect(nine.effects).toEqual([]);
    const tenth = add(nine.state, "clap", 900);
    expect(tenth.effects).toEqual(["clap"]);
    const eleventh = add(tenth.state, "clap", 1000);
    expect(eleventh.effects).toEqual([]);
  });

  it("9 回では演出は出ない", () => {
    const result = addMany(createComboState(), "party", 9, 0);
    expect(result.effects).toEqual([]);
    expect(result.jumbo).toBe(false);
  });

  it("5 秒より前の分は数えない", () => {
    // 0 の 1 回は 5001 の時点では窓の外。あとの 9 回だけでは足りない。
    const state = add(createComboState(), "clap", 0).state;
    const result = addMany(state, "clap", 9, 5001, 0);
    expect(result.effects).toEqual([]);
    // 窓の中の 9 回に 1 回足すと数える分が 10 回になる。
    expect(add(result.state, "clap", 5001).effects).toEqual(["clap"]);
  });

  it("ちょうど 5 秒前の回数は数える", () => {
    const state = add(createComboState(), "clap", 0).state;
    const result = addMany(state, "clap", 9, 5000, 0);
    expect(result.effects).toEqual(["clap"]);
  });

  it("演出後 10 秒は同じ種類の演出が出ない", () => {
    const first = triggerEffect(createComboState(), "clap", 0);
    expect(first.effects).toEqual(["clap"]);
    // 演出から 1 秒後に 10 回集めても出ない。
    const duringCooldown = addMany(first.state, "clap", 10, 1000, 0);
    expect(duringCooldown.effects).toEqual([]);
    // 演出からちょうど 10 秒たった時点の追加では出せる。
    const afterCooldown = addMany(duringCooldown.state, "clap", 10, 10000, 0);
    expect(afterCooldown.effects).toEqual(["clap"]);
  });

  it("種類ごとに別々に数える", () => {
    let state = createComboState();
    for (let i = 0; i < 9; i += 1) {
      state = add(state, "clap", i * 100).state;
      state = add(state, "heart", i * 100 + 50).state;
    }
    expect(advanceCombo(state, null, 900).effects).toEqual([]);
    const result = add(state, "heart", 950);
    expect(result.effects).toEqual(["heart"]);
  });

  it("rocket は他の種類と別に数えられ、コンボが出る", () => {
    let state = createComboState();
    for (let i = 0; i < 9; i += 1) {
      state = add(state, "clap", i * 100).state;
      state = add(state, "rocket", i * 100 + 50).state;
    }
    expect(advanceCombo(state, null, 900).effects).toEqual([]);
    const result = add(state, "rocket", 950);
    expect(result.effects).toEqual(["rocket"]);
    expect(result.gauges).toEqual([
      { reaction: "clap", count: 9 },
      { reaction: "rocket", count: 10 },
    ]);
  });

  it("3 回からゲージが出て、回数が減ったら消える", () => {
    const two = addMany(createComboState(), "clap", 2, 0);
    expect(two.gauges).toEqual([]);
    const three = add(two.state, "clap", 200);
    expect(three.gauges).toEqual([{ reaction: "clap", count: 3 }]);
    const seven = addMany(three.state, "clap", 4, 300);
    expect(seven.gauges).toEqual([{ reaction: "clap", count: 7 }]);
    // 追加なしで時刻だけ進めると、窓の外に出た分はゲージから消える。
    // 5301 の窓には 400、500、600 の 3 回だけが残る。
    expect(advanceCombo(seven.state, null, 5301).gauges).toEqual([{ reaction: "clap", count: 3 }]);
    expect(advanceCombo(seven.state, null, 5601).gauges).toEqual([]);
  });

  it("ゲージは種類ごとに回数を出す", () => {
    let state = addMany(createComboState(), "clap", 4, 0).state;
    state = addMany(state, "wow", 3, 100).state;
    expect(advanceCombo(state, null, 200).gauges).toEqual([
      { reaction: "clap", count: 4 },
      { reaction: "wow", count: 3 },
    ]);
  });
});

describe("advanceCombo の全部盛り", () => {
  it("30 秒以内に 4 種類の演出が成立したら全部盛りが出る", () => {
    let state = createComboState();
    let result = triggerEffect(state, "clap", 0);
    expect(result.jumbo).toBe(false);
    state = result.state;
    result = triggerEffect(state, "laugh", 1000);
    expect(result.jumbo).toBe(false);
    state = result.state;
    result = triggerEffect(state, "party", 2000);
    expect(result.jumbo).toBe(false);
    state = result.state;
    const fourth = triggerEffect(state, "heart", 3000);
    expect(fourth.effects).toEqual(["heart"]);
    expect(fourth.jumbo).toBe(true);
  });

  it("3 種類だけでは全部盛りは出ない", () => {
    let state = createComboState();
    for (const [reaction, at] of [
      ["clap", 0],
      ["laugh", 1000],
      ["party", 2000],
    ] as const) {
      const result = triggerEffect(state, reaction, at);
      expect(result.jumbo).toBe(false);
      state = result.state;
    }
    expect(advanceCombo(state, null, 3000).jumbo).toBe(false);
  });

  it("同じ種類の演出を繰り返しても種類数は増えない", () => {
    let state = createComboState();
    let result = triggerEffect(state, "clap", 0);
    expect(result.jumbo).toBe(false);
    state = result.state;
    for (const at of [10000, 20000, 30000]) {
      result = triggerEffect(state, "clap", at);
      expect(result.effects).toEqual(["clap"]);
      expect(result.jumbo).toBe(false);
      state = result.state;
    }
  });

  it("4 種類目が 30 秒より後なら全部盛りは出ない", () => {
    let state = createComboState();
    state = triggerEffect(state, "clap", 0).state;
    state = triggerEffect(state, "laugh", 1000).state;
    state = triggerEffect(state, "party", 2000).state;
    const result = triggerEffect(state, "heart", 31000);
    expect(result.effects).toEqual(["heart"]);
    expect(result.jumbo).toBe(false);
  });

  it("全部盛りの後 60 秒は出直さず、ちょうど 60 秒で出せる", () => {
    let state = createComboState();
    state = triggerEffect(state, "clap", 0).state;
    state = triggerEffect(state, "laugh", 1000).state;
    state = triggerEffect(state, "party", 2000).state;
    const jumbo = triggerEffect(state, "heart", 3000);
    expect(jumbo.jumbo).toBe(true);
    state = jumbo.state;

    // 60 秒以内にもう一度 4 種類の演出が成立しても、全部盛りは出直さない。
    state = triggerEffect(state, "clap", 13000).state;
    state = triggerEffect(state, "laugh", 14000).state;
    state = triggerEffect(state, "party", 15000).state;
    const secondRound = triggerEffect(state, "heart", 16000);
    expect(secondRound.effects).toEqual(["heart"]);
    expect(secondRound.jumbo).toBe(false);
    state = secondRound.state;

    // 最初の全部盛りからちょうど 60 秒後に 4 種類目が成立すると出せる。
    state = triggerEffect(state, "clap", 60000).state;
    state = triggerEffect(state, "laugh", 61000).state;
    state = triggerEffect(state, "party", 62000).state;
    expect(triggerEffect(state, "heart", 63000).jumbo).toBe(true);
  });
});

describe("advanceCombo の状態の扱い", () => {
  it("追加なしの再計算だけでは演出は出ない", () => {
    // クールダウン中に集めた分は、時刻が進んだだけでは出ない。
    // 次に追加されたときに窓の中に残っていれば数える。
    const first = triggerEffect(createComboState(), "clap", 0);
    const duringCooldown = addMany(first.state, "clap", 10, 6000, 0);
    expect(duringCooldown.effects).toEqual([]);
    expect(advanceCombo(duringCooldown.state, null, 10000).effects).toEqual([]);
    expect(add(duringCooldown.state, "clap", 10000).effects).toEqual(["clap"]);
  });

  it("入力の状態を変更しない", () => {
    const initial = createComboState();
    const result = add(initial, "clap", 0);
    expect(initial.receivedAtByReaction.clap).toBeUndefined();
    expect(result.state.receivedAtByReaction.clap).toEqual([0]);
    const more = add(result.state, "clap", 100);
    expect(result.state.receivedAtByReaction.clap).toEqual([0]);
    expect(more.state.receivedAtByReaction.clap).toEqual([0, 100]);
  });
});
