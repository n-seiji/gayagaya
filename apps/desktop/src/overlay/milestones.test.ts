import type { User } from "@nico-dou/shared";
import { describe, expect, it } from "vitest";
import {
  applyMilestoneSnapshot,
  applyMilestoneUser,
  createMilestoneTrackingState,
  crossedMilestone,
} from "./milestones";

// 受け入れ条件は設計書 8.6 と 10.1 フェーズ 9 の値 (10,000 円ごと、厳密に超えたとき)
// をそのまま使う。定数を import して期待値を組み立てない。

const user = (id: string, superchatTotal: number): User => ({
  id,
  name: id,
  email: `${id}@example.com`,
  superchatTotal,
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
  it("snapshot では祝わず、合計を基準にする", () => {
    const state = applyMilestoneSnapshot(createMilestoneTrackingState(), [
      user("a", 15000),
      user("b", 10000),
    ]);
    expect(state.total).toBe(25000);
  });

  it("user イベントで全員の合計が節目を超えたときだけ祝う", () => {
    const snapshot = applyMilestoneSnapshot(createMilestoneTrackingState(), [
      user("a", 6000),
      user("b", 3000),
    ]);
    // b の合計だけでは 10,000 円に届かないが、全員の合計は超える。
    const crossed = applyMilestoneUser(snapshot, user("b", 8000));
    expect(crossed.state.total).toBe(14000);
    expect(crossed.milestone).toBe(10000);

    const notCrossed = applyMilestoneUser(snapshot, user("b", 3999));
    expect(notCrossed.state.total).toBe(9999);
    expect(notCrossed.milestone).toBeNull();
  });

  it("同じ user イベントを繰り返しても同じ節目で出直さない", () => {
    const snapshot = applyMilestoneSnapshot(createMilestoneTrackingState(), [user("a", 8000)]);
    const first = applyMilestoneUser(snapshot, user("a", 11000));
    expect(first.milestone).toBe(10000);
    const repeated = applyMilestoneUser(first.state, user("a", 11000));
    expect(repeated.milestone).toBeNull();
    expect(repeated.state.total).toBe(11000);
  });

  it("再接続相当の snapshot の後、同じ節目では祝わず、次の節目で祝う", () => {
    const snapshot = applyMilestoneSnapshot(createMilestoneTrackingState(), [user("a", 8000)]);
    const crossed = applyMilestoneUser(snapshot, user("a", 11000));
    expect(crossed.milestone).toBe(10000);

    // 再接続で同じ合計の snapshot が来ても祝わない。
    const reconnected = applyMilestoneSnapshot(crossed.state, [user("a", 11000)]);
    expect(reconnected.total).toBe(11000);

    const sameMilestone = applyMilestoneUser(reconnected, user("a", 11500));
    expect(sameMilestone.milestone).toBeNull();

    const nextMilestone = applyMilestoneUser(sameMilestone.state, user("a", 20500));
    expect(nextMilestone.state.total).toBe(20500);
    expect(nextMilestone.milestone).toBe(20000);
  });

  it("入力の状態を変更しない", () => {
    const initial = createMilestoneTrackingState();
    const snapshot = applyMilestoneSnapshot(initial, [user("a", 8000)]);
    expect(initial.total).toBe(0);
    const crossed = applyMilestoneUser(snapshot, user("a", 11000));
    expect(snapshot.total).toBe(8000);
    expect(crossed.state.total).toBe(11000);
  });
});
