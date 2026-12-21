import { describe, expect, it } from "vitest";
import { rankStyle } from "./rankStyle";

describe("順位の見た目", () => {
  it.each([
    [1, "gold", 1.5],
    [2, "silver", 1.25],
    [3, "bronze", 1.1],
  ] as const)("%i 位は、%s の王冠と %f 倍の文字になる", (rank, crown, scale) => {
    expect(rankStyle(rank)).toEqual({ crown, scale });
  });

  it("4 位以下は、王冠なしで文字も大きくしない", () => {
    expect(rankStyle(4)).toEqual({ crown: null, scale: 1 });
    expect(rankStyle(10)).toEqual({ crown: null, scale: 1 });
  });
});
