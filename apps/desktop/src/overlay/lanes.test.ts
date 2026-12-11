import { describe, expect, it } from "vitest";
import {
  MAX_ENTRY_WAIT_MS,
  laneGridFor,
  laneRequestFor,
  pickLane,
  type LaneGrid,
  type LaneOccupant,
  type LaneRequest,
  type LaneState,
} from "./lanes";

/** 横 1000px を通る 200px の文字を 6 秒で流す、ふつうのコメント。 */
const occupant = (overrides: Partial<LaneOccupant> = {}): LaneOccupant => ({
  enteredAt: 0,
  durationMs: 6000,
  length: 200,
  travel: 1200,
  heading: 1,
  ...overrides,
});

const request = (overrides: Partial<LaneRequest> = {}): LaneRequest => ({
  ...occupant(),
  span: 1,
  ...overrides,
});

const grid = (count: number): LaneGrid => ({ pitch: 34, count });

const RANDOM_ROLLS = [0, 0.3, 0.6, 0.99] as const;

/** どの乱数でも同じレーンになることを確かめ、そのレーンを返す。 */
const laneForEveryRoll = (state: LaneState, g: LaneGrid, newcomer: LaneRequest, now: number) => {
  const lanes = new Set(
    RANDOM_ROLLS.map((roll) => pickLane(state, g, newcomer, now, () => roll).lane),
  );
  expect([...lanes]).toHaveLength(1);
  return [...lanes][0];
};

describe("pickLane", () => {
  it("空いているレーンの中から乱数で選ぶ (上から順に埋まらない)", () => {
    const empty: LaneState = [];
    const picked = RANDOM_ROLLS.map(
      (roll) => pickLane(empty, grid(4), request(), 0, () => roll).lane,
    );
    expect(picked).toEqual([0, 1, 2, 3]);
  });

  it("速くて短いコメントは、遅くて長いコメントに追いつくあいだ同じレーンに置かない", () => {
    const slowLong = occupant({ durationMs: 9000, length: 600, travel: 1600 });
    const fastShort = request({ durationMs: 4000, length: 100, travel: 1100 });
    // 先頭が十分に入ったあとでも、追いつくので空いているレーン 1 を選ぶ。
    expect(laneForEveryRoll([slowLong, null], grid(2), fastShort, 4000)).toBe(1);
  });

  it("同じ速さなら、先のコメントが画面に入り切って間が空いたあとに同じレーンを使える", () => {
    const first = occupant();
    // 幅 200px が入り切るまで (200 / 0.2 = 1000ms) と、その後に空ける間 (24px = 120ms) は使えない。
    const enteredAt = 1000 + 120;
    expect(laneForEveryRoll([first, null], grid(2), request(), 1000)).toBe(1);
    expect(laneForEveryRoll([first, null], grid(2), request(), enteredAt - 1)).toBe(1);
    const state: LaneState = [first, null];
    expect(pickLane(state, grid(2), request(), enteredAt + 1, () => 0).lane).toBe(0);
    expect(pickLane(state, grid(2), request(), enteredAt + 1, () => 0.99).lane).toBe(1);
  });

  it("逆向きのコメントは、先のコメントが画面を出るまで同じレーンを使わない", () => {
    const rightToLeft = occupant({ heading: 1 });
    const leftToRight = request({ heading: -1 });
    expect(laneForEveryRoll([rightToLeft, null], grid(2), leftToRight, 5999)).toBe(1);
    expect(pickLane([rightToLeft, null], grid(2), leftToRight, 6000, () => 0).lane).toBe(0);
  });

  it("2 レーン分の高さのコメントは、隣り合う空きレーン 2 本を取る", () => {
    const busy = occupant({ heading: -1 });
    const state: LaneState = [busy, null, null, busy];
    const result = pickLane(state, grid(4), request({ span: 2 }), 100, () => 0.5);
    expect(result.lane).toBe(1);
    expect(result.state[1]).toEqual(occupant({ enteredAt: 100 }));
    expect(result.state[2]).toEqual(occupant({ enteredAt: 100 }));
    expect(result.state[0]).toBe(busy);
    expect(result.state[3]).toBe(busy);
  });

  it("レーン数より大きいコメントは全レーンを取る", () => {
    const result = pickLane([], grid(3), request({ span: 9 }), 0, () => 0.99);
    expect(result.lane).toBe(0);
    expect(result.state.filter((o) => o !== null)).toHaveLength(3);
  });

  it("空きが無いときは、いちばん早く空くレーンを選ぶ", () => {
    const state: LaneState = [
      occupant({ heading: -1, enteredAt: 0, durationMs: 9000 }),
      occupant({ heading: -1, enteredAt: 2000, durationMs: 6000 }),
      occupant({ heading: -1, enteredAt: 1000, durationMs: 9000 }),
    ];
    expect(laneForEveryRoll(state, grid(3), request(), 3000)).toBe(1);
  });

  it("空きレーンがあれば待たず、その時刻をコメントが入った時刻として覚える", () => {
    const result = pickLane([occupant({ heading: -1 }), null], grid(2), request(), 700, () => 0.99);
    expect(result.waitMs).toBe(0);
    expect(result.state[1]?.enteredAt).toBe(700);
  });

  it("空きが無いときは、いちばん早く空くまでの時間だけ待たせ、入る時刻はその分遅れる", () => {
    // 逆向きなので、先のコメントが画面を出る 0 + 6000 まで空かない。
    const state: LaneState = [occupant({ heading: -1 })];
    const result = pickLane(state, grid(1), request(), 5000, () => 0);
    expect(result.waitMs).toBe(1000);
    expect(result.state[0]?.enteredAt).toBe(6000);
  });

  it("待たせる時間には上限がある", () => {
    const state: LaneState = [occupant({ heading: -1, durationMs: 60_000 })];
    const result = pickLane(state, grid(1), request(), 0, () => 0);
    expect(result.waitMs).toBe(MAX_ENTRY_WAIT_MS);
    expect(result.state[0]?.enteredAt).toBe(MAX_ENTRY_WAIT_MS);
  });

  it("待たされたコメントの後ろへ続くコメントは、待った後の入る時刻を基準に空きを測る", () => {
    const state: LaneState = [occupant({ heading: -1 })];
    const first = pickLane(state, grid(1), request(), 5000, () => 0);
    // 1 件目は 6000 に入る。同じ向きの 2 件目は 6000 より前には空かない。
    const second = pickLane(first.state, grid(1), request(), 5000, () => 0);
    expect(second.waitMs).toBeGreaterThan(first.waitMs);
  });

  it("0.8 秒で流れる速いコメントでも、先の遅いコメントに追いつく前には入らない", () => {
    // 先は 6 秒かけて 0 から流れる。後ろの 0.8 秒のコメントは、先が出る前に追いついてしまう間は待つ。
    const state: LaneState = [occupant()];
    const ultrafast = request({ durationMs: 800 });
    expect(pickLane(state, grid(1), ultrafast, 4000, () => 0).waitMs).toBeGreaterThan(0);
    expect(pickLane(state, grid(1), ultrafast, 5400, () => 0).waitMs).toBe(0);
  });

  it("元の状態を書き換えず、選んだレーンだけを新しいコメントにする", () => {
    const state: LaneState = [null, null];
    const result = pickLane(state, grid(2), request(), 10, () => 0.99);
    expect(state).toEqual([null, null]);
    expect(result.state).toEqual([null, occupant({ enteredAt: 10 })]);
  });

  it("壊れた入力でも投げずに範囲内のレーンを返す", () => {
    const broken = request({ durationMs: Number.NaN, travel: Number.NaN, span: Number.NaN });
    const result = pickLane(
      [occupant({ enteredAt: Number.NaN })],
      grid(Number.NaN),
      broken,
      Number.NaN,
      () => Number.NaN,
    );
    expect(result.lane).toBe(0);
  });
});

describe("laneGridFor / laneRequestFor", () => {
  const input = {
    screenWidth: 1000,
    screenHeight: 700,
    textWidth: 300,
    textHeight: 62,
    durationMs: 6000,
  } as const;

  it("横は行、縦は列に分け、コメントの大きさに依らず刻みが一定", () => {
    const horizontal = laneGridFor("rtl", 1000, 700);
    expect(horizontal).toEqual(laneGridFor("ltr", 1000, 700));
    expect(horizontal.count * horizontal.pitch).toBeLessThanOrEqual(700);
    const vertical = laneGridFor("ttb", 1000, 700);
    expect(vertical.count * vertical.pitch).toBeLessThanOrEqual(1000);
    expect(laneGridFor("btt", 1000, 700)).toEqual(vertical);
  });

  it("コメントが進行方向と直角にまたがるレーン数と、進行方向の長さ・距離を求める", () => {
    const horizontal = laneRequestFor("rtl", input);
    expect(horizontal.span).toBe(Math.ceil(62 / laneGridFor("rtl", 1000, 700).pitch));
    expect(horizontal.length).toBe(300);
    expect(horizontal.travel).toBe(1300);
    const vertical = laneRequestFor("ttb", input);
    expect(vertical.span).toBe(Math.ceil(300 / laneGridFor("ttb", 1000, 700).pitch));
    expect(vertical.length).toBe(62);
    expect(vertical.travel).toBe(762);
    expect(laneRequestFor("tl-br", input).span).toBe(1);
  });

  it("逆向きの組は向きの符号が逆になる", () => {
    expect(laneRequestFor("rtl", input).heading).toBe(-laneRequestFor("ltr", input).heading);
    expect(laneRequestFor("ttb", input).heading).toBe(-laneRequestFor("btt", input).heading);
  });
});
