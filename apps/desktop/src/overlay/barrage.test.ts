import { describe, expect, it } from "vitest";
import { advanceBarrage, barrageKey, createBarrageState, type BarrageState } from "./barrage";

// しきい値は設計書 8.7 の値 (窓 10 秒、残像は最大 4、4 件で弾幕、クールダウン 20 秒) をそのまま使う。

const KEY = "うおおお";

/** 同じ key を step ミリ秒おきに count 回入れ、最後の結果を返す。 */
const repeat = (state: BarrageState, count: number, startAt: number, step = 100) => {
  let result = advanceBarrage(state, KEY, startAt);
  for (let i = 1; i < count; i += 1) result = advanceBarrage(result.state, KEY, startAt + i * step);
  return result;
};

describe("barrageKey", () => {
  it("全角半角・大文字小文字・空白の違いを同じ文面として扱う", () => {
    expect(barrageKey("ＷＷＷ")).toBe(barrageKey("www"));
    expect(barrageKey("Nice Job")).toBe(barrageKey("nicejob"));
    expect(barrageKey("すごい　ね")).toBe(barrageKey("すごいね"));
  });

  it("同じ文字の 4 つ以上の連続は 3 つに畳む", () => {
    expect(barrageKey("うおおおお")).toBe(barrageKey("うおおおおおおお"));
    expect(barrageKey("www")).toBe(barrageKey("wwwwwww"));
    expect(barrageKey("ww")).not.toBe(barrageKey("www"));
  });

  it("末尾の句読点・記号・伸ばし棒は無視する", () => {
    expect(barrageKey("すごい！！")).toBe(barrageKey("すごい"));
    expect(barrageKey("すごい？。")).toBe(barrageKey("すごい"));
    expect(barrageKey("すごい〜")).toBe(barrageKey("すごい"));
    expect(barrageKey("すごい…")).toBe(barrageKey("すごい"));
  });

  it("記号と空白だけの本文は空の key になる", () => {
    expect(barrageKey(" ！！ 。")).toBe("");
  });
});

describe("advanceBarrage", () => {
  it("最初の 1 件は水準 1 で、残像も弾幕も出ない", () => {
    const result = advanceBarrage(createBarrageState(), KEY, 0);
    expect(result).toMatchObject({ level: 1, echoes: 0, wall: false });
  });

  it("窓の中の同じ key の件数が水準になり、残像は水準 - 1 で最大 4 件", () => {
    const second = repeat(createBarrageState(), 2, 0);
    expect(second).toMatchObject({ level: 2, echoes: 1, wall: false });
    const third = repeat(createBarrageState(), 3, 0);
    expect(third).toMatchObject({ level: 3, echoes: 2, wall: false });
    // 4 件目は弾幕。クールダウン中の 5、6 件目は残像が 4 件で頭打ち。
    const wall = repeat(createBarrageState(), 4, 0);
    const fifth = advanceBarrage(wall.state, KEY, 400);
    const sixth = advanceBarrage(fifth.state, KEY, 500);
    expect(fifth).toMatchObject({ level: 5, echoes: 4, wall: false });
    expect(sixth).toMatchObject({ level: 6, echoes: 4, wall: false });
  });

  it("4 件目で弾幕になり、弾幕のコメントには残像を付けない", () => {
    const result = repeat(createBarrageState(), 4, 0);
    expect(result).toMatchObject({ level: 4, echoes: 0, wall: true });
  });

  it("窓の外に出た分は数えない (ちょうど窓だけ前は数える)", () => {
    const first = advanceBarrage(createBarrageState(), KEY, 0);
    expect(advanceBarrage(first.state, KEY, 10_000).level).toBe(2);
    expect(advanceBarrage(first.state, KEY, 10_001).level).toBe(1);
  });

  it("key が違えば別々に数える", () => {
    const a = repeat(createBarrageState(), 3, 0);
    expect(advanceBarrage(a.state, "べつ", 300).level).toBe(1);
  });

  it("弾幕の後 20 秒は同じ key で弾幕を出さず、過ぎれば再び出せる", () => {
    const first = repeat(createBarrageState(), 4, 0);
    expect(first.wall).toBe(true);
    // 窓の中で 4 件以上たまっていても、クールダウン中は出ない。
    const during = repeat(first.state, 4, 5000);
    expect(during.wall).toBe(false);
    const after = repeat(during.state, 4, 20_000);
    expect(after.wall).toBe(true);
  });

  it("空の key は何件重なっても一致扱いにならない", () => {
    let result = advanceBarrage(createBarrageState(), "", 0);
    for (let i = 1; i < 6; i += 1) result = advanceBarrage(result.state, "", i * 100);
    expect(result).toMatchObject({ level: 1, echoes: 0, wall: false });
  });

  it("窓の外の key と終わったクールダウンは状態から消える", () => {
    const walled = repeat(createBarrageState(), 4, 0);
    const later = advanceBarrage(walled.state, "べつ", 30_000);
    expect([...later.state.seenAtByKey.keys()]).toEqual(["べつ"]);
    expect(later.state.lastWallAtByKey.size).toBe(0);
  });

  it.each(["constructor", "__proto__", "toString", "hasOwnProperty"])(
    "本文が %s でも普通の文面として数える",
    (key) => {
      const first = advanceBarrage(createBarrageState(), key, 0);
      expect(first).toMatchObject({ level: 1, echoes: 0, wall: false });
      const second = advanceBarrage(first.state, key, 100);
      expect(second).toMatchObject({ level: 2, echoes: 1, wall: false });
    },
  );

  it("入力の状態を書き換えない", () => {
    const state = repeat(createBarrageState(), 4, 0).state;
    const snapshot = structuredClone(state);
    advanceBarrage(state, KEY, 25_000);
    expect(state).toEqual(snapshot);
  });

  it("壊れた時刻でも投げない", () => {
    const result = advanceBarrage(createBarrageState(), KEY, Number.NaN);
    expect(result.level).toBe(1);
  });
});
