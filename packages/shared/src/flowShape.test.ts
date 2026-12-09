import { describe, expect, it } from "vitest";
import { PATH_SHAPES, shapeOffset } from "./flowShape";

const SAMPLES = 97;

describe("shapeOffset", () => {
  it.each(PATH_SHAPES)("%s は始点と終点で 0、全体で -1〜1 に収まる", (shape) => {
    expect(shapeOffset(shape, 0)).toBeCloseTo(0);
    expect(shapeOffset(shape, 1)).toBeCloseTo(0);
    for (let i = 0; i < SAMPLES; i += 1) {
      expect(Math.abs(shapeOffset(shape, i / (SAMPLES - 1)))).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it("straight は常に 0", () => {
    for (let i = 0; i < SAMPLES; i += 1) {
      expect(shapeOffset("straight", i / (SAMPLES - 1))).toBe(0);
    }
  });

  it("curve は真ん中で最大、zigzag は両側へ振れる", () => {
    expect(shapeOffset("curve", 0.5)).toBeCloseTo(1);
    const zigzag = Array.from({ length: SAMPLES }, (_, i) =>
      shapeOffset("zigzag", i / (SAMPLES - 1)),
    );
    expect(Math.max(...zigzag)).toBeCloseTo(1);
    expect(Math.min(...zigzag)).toBeCloseTo(-1);
  });
});
