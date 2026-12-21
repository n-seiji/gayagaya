import type { Comment } from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import { applyMilestoneComment, baselineMilestoneState, crossedMilestone } from "./milestones";

// 受け入れ条件は設計書 8.6 の値 (10,000 ごと、厳密に超えたとき) をそのまま使う。
// 定数を import して期待値を組み立てない。

const comment = (id: string, superchatAmount: Comment["superchatAmount"]): Comment => ({
  id,
  body: id,
  direction: "rtl",
  superchatAmount,
  flowSpeed: "normal",
  textSize: "medium",
  seq: 1,
  createdAt: 0,
  user: { id: "u", name: "u" },
});

describe("crossedMilestone の節目の判定", () => {
  it("節目をまたいだときだけ返す", () => {
    expect(crossedMilestone(0, 9999, 10000)).toBeNull();
    expect(crossedMilestone(9000, 10001, 10000)).toBe(10000);
    expect(crossedMilestone(10001, 19999, 10000)).toBeNull();
    expect(crossedMilestone(19999, 20001, 10000)).toBe(20000);
  });

  it("ちょうど節目に着地しただけでは返さず、次の増加で返す", () => {
    expect(crossedMilestone(0, 10000, 10000)).toBeNull();
    expect(crossedMilestone(5000, 10000, 10000)).toBeNull();
    expect(crossedMilestone(10000, 10001, 10000)).toBe(10000);
    expect(crossedMilestone(10000, 20000, 10000)).toBe(10000);
  });

  it("一度に複数またいだら一番上の節目を返す", () => {
    expect(crossedMilestone(0, 25001, 10000)).toBe(20000);
    expect(crossedMilestone(9000, 30001, 10000)).toBe(30000);
  });

  it("合計が増えなければ返さない", () => {
    expect(crossedMilestone(15000, 15000, 10000)).toBeNull();
    expect(crossedMilestone(20000, 10000, 10000)).toBeNull();
  });

  it("刻みは引数で決まる", () => {
    expect(crossedMilestone(0, 25, 10)).toBe(20);
    expect(crossedMilestone(0, 20, 10)).toBe(10);
    expect(crossedMilestone(19, 21, 10)).toBe(20);
  });
});

describe("合計の追跡", () => {
  it("読み込んだ履歴の合計を基準にし、祝わない", () => {
    const state = baselineMilestoneState([
      comment("a", 10000),
      comment("b", 500),
      comment("c", null),
    ]);
    expect(state.total).toBe(10500);
  });

  it("基準を超えて 10,000 の節目をまたいだコメントで 1 回だけ祝う", () => {
    const base = baselineMilestoneState([comment("a", 5000), comment("b", 1000)]);
    const crossed = applyMilestoneComment(base, comment("c", 5000));
    expect(crossed.state.total).toBe(11000);
    expect(crossed.milestone).toBe(10000);

    const next = applyMilestoneComment(crossed.state, comment("d", 500));
    expect(next.milestone).toBeNull();
    expect(next.state.total).toBe(11500);
  });

  it("基準がすでに節目を越えていても、その節目は祝わず、次の節目で祝う", () => {
    const base = baselineMilestoneState([comment("a", 10000), comment("b", 5000)]);
    expect(applyMilestoneComment(base, comment("c", 500)).milestone).toBeNull();
    const toTwenty = applyMilestoneComment(base, comment("c", 10000));
    expect(toTwenty.state.total).toBe(25000);
    expect(toTwenty.milestone).toBe(20000);
  });

  it("通常のコメントは合計を変えず、祝わない", () => {
    const base = baselineMilestoneState([comment("a", 5000)]);
    const result = applyMilestoneComment(base, comment("b", null));
    expect(result.state).toEqual(base);
    expect(result.milestone).toBeNull();
  });

  it("入力の状態を変更しない", () => {
    const base = baselineMilestoneState([comment("a", 5000)]);
    applyMilestoneComment(base, comment("b", 5000));
    expect(base.total).toBe(5000);
  });
});
