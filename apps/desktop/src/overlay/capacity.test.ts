import { describe, expect, it } from "vitest";
import { MAX_COMMENTS_ON_SCREEN, canShow } from "./capacity";

describe("canShow", () => {
  it("本物のコメントは上限の手前まで置ける", () => {
    expect(canShow("original", 0)).toBe(true);
    expect(canShow("original", MAX_COMMENTS_ON_SCREEN - 1)).toBe(true);
    expect(canShow("original", MAX_COMMENTS_ON_SCREEN)).toBe(false);
  });

  it("残像と弾幕の複製は、本物のコメントのために枠を残して止まる", () => {
    let copyLimit = 0;
    while (canShow("copy", copyLimit)) copyLimit += 1;
    expect(copyLimit).toBeGreaterThan(0);
    expect(copyLimit).toBeLessThan(MAX_COMMENTS_ON_SCREEN);
    // 複製が止まっても、本物のコメントはまだ置ける。
    expect(canShow("original", copyLimit)).toBe(true);
  });
});
