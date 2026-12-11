import { describe, expect, it } from "vitest";
import { formatAmount, SUPERCHATS } from "./superchat";

describe("formatAmount", () => {
  it("単位の絵文字を数字の前に空白なしで置き、数字は桁区切りにする", () => {
    expect(formatAmount(100)).toBe("💰100");
    expect(formatAmount(1000)).toBe("💰1,000");
    expect(formatAmount(10000)).toBe("💰10,000");
  });
});

describe("スパチャの色", () => {
  it("画面部品用の色 5 色は互いに違う (金額の段が色で見分けられる)", () => {
    expect(new Set(SUPERCHATS.map((s) => s.uiColor)).size).toBe(SUPERCHATS.length);
  });
});
