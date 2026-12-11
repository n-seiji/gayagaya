import { describe, expect, it } from "vitest";
import { barRatio, countdownLabel, moreWinnersLabel } from "./quizFormat";

describe("クイズの表示用の文字と比率", () => {
  it("棒の長さは、いちばん多い選択肢を 1 とした割合 (誰も選ばなければ全部 0)", () => {
    const counts = { A: 2, B: 8, C: 0, D: 4 };
    expect([counts.A, counts.B, counts.C, counts.D].map((n) => barRatio(n, counts))).toEqual([
      0.25, 1, 0, 0.5,
    ]);
    expect(barRatio(0, { A: 0, B: 0, C: 0, D: 0 })).toBe(0);
  });

  it("残り時間は切り上げた秒数で、過ぎたら終わりの文にする", () => {
    expect(countdownLabel(20_000, 0)).toBe("20");
    expect(countdownLabel(20_000, 19_001)).toBe("1");
    expect(countdownLabel(20_000, 20_000)).toBe("Time's up!");
    expect(countdownLabel(20_000, 30_000)).toBe("Time's up!");
  });

  it("表示しきれなかった正解者は人数で示す", () => {
    expect(moreWinnersLabel(3)).toBe("+3 more");
  });
});
