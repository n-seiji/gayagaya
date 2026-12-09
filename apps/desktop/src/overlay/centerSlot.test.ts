import { describe, expect, it } from "vitest";
import { leastUsedSlot, withSlotReleased, withSlotUsed } from "./centerSlot";

describe("leastUsedSlot", () => {
  it("全部空なら 0 番", () => {
    expect(leastUsedSlot([0, 0, 0])).toBe(0);
  });

  it("使用数が同じなら小さい番号を選ぶ", () => {
    expect(leastUsedSlot([1, 1, 1])).toBe(0);
    expect(leastUsedSlot([1, 0, 0])).toBe(1);
  });

  it("4 つ目以降は、使われている数がいちばん少ない枠を選ぶ", () => {
    expect(leastUsedSlot([2, 1, 1])).toBe(1);
    expect(leastUsedSlot([2, 2, 1])).toBe(2);
  });

  it("解放すると、その枠がまた選ばれる", () => {
    const counts = withSlotUsed([1, 1, 1], leastUsedSlot([1, 1, 1]));
    expect(counts).toEqual([2, 1, 1]);
    expect(leastUsedSlot(counts)).toBe(1);
    const released = withSlotReleased(counts, 0);
    expect(released).toEqual([1, 1, 1]);
    expect(leastUsedSlot(released)).toBe(0);
  });

  it("入力を書き換えず、0 を下回らない", () => {
    const counts = [0, 1, 0] as const;
    withSlotUsed(counts, 0);
    expect(counts).toEqual([0, 1, 0]);
    expect(withSlotReleased([0, 1, 0], 0)).toEqual([0, 1, 0]);
  });
});
