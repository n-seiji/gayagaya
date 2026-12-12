import { describe, expect, it } from "vitest";
import { WORDMARK } from "./wordmark";

describe("WORDMARK", () => {
  it("gayagaya の 8 文字ぶんの輪郭があり、a だけに色が付く", () => {
    expect(WORDMARK.letters).toHaveLength(8);
    const tones = WORDMARK.letters.map((letter) => letter.tone);
    expect(tones.map((tone, index) => (tone ? index : -1)).filter((i) => i >= 0)).toEqual([
      1, 3, 5, 7,
    ]);
    expect([..."gayagaya"].map((c, i) => (c === "a" ? i : -1)).filter((i) => i >= 0)).toEqual([
      1, 3, 5, 7,
    ]);
  });

  it("viewBox は正で、どの輪郭も空でなく M で始まる", () => {
    expect(WORDMARK.width).toBeGreaterThan(0);
    expect(WORDMARK.height).toBeGreaterThan(0);
    for (const letter of WORDMARK.letters) expect(letter.path).toMatch(/^M\S/);
  });
});
