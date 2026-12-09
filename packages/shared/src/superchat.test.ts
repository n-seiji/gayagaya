import { describe, expect, it } from "vitest";
import { formatGaya, GAYA_UNIT } from "./superchat";

describe("formatGaya", () => {
  it("単位は半角カタカナのｶﾞﾔ (U+FF76 U+FF9E U+FF94)", () => {
    expect(GAYA_UNIT).toBe("\uFF76\uFF9E\uFF94");
  });

  it("桁区切りの数字に単位を空白なしで続ける", () => {
    expect(formatGaya(100)).toBe("100" + GAYA_UNIT);
    expect(formatGaya(1000)).toBe("1,000" + GAYA_UNIT);
    expect(formatGaya(10000)).toBe("10,000" + GAYA_UNIT);
  });
});
