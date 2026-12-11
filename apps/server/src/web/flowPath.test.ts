import { describe, expect, it } from "vitest";
import { pathPoints } from "./flowPath";

const FROM = { x: 0, y: 0 };
const TO = { x: 100, y: 0 };

describe("pathPoints", () => {
  it("どの形でも始点と終点を通る", () => {
    for (const shape of ["straight", "zigzag", "curve"] as const) {
      const points = pathPoints(FROM, TO, shape, 20, 24);
      expect(points[0]?.x).toBeCloseTo(0);
      expect(points[0]?.y).toBeCloseTo(0);
      expect(points.at(-1)?.x).toBeCloseTo(100);
      expect(points.at(-1)?.y).toBeCloseTo(0);
    }
  });

  it("まっすぐは進行方向からずれない", () => {
    const points = pathPoints(FROM, TO, "straight", 20, 24);
    expect(points.every((point) => point.y === 0)).toBe(true);
  });

  it("カーブは真ん中でいちばん大きく膨らむ", () => {
    const points = pathPoints(FROM, TO, "curve", 20, 24);
    expect(Math.abs(points[12]?.y ?? 0)).toBeCloseTo(20);
  });

  it("ジグザグは中心線の両側を行き来する", () => {
    const ys = pathPoints(FROM, TO, "zigzag", 20, 24).map((point) => point.y);
    expect(Math.max(...ys)).toBeCloseTo(20);
    expect(Math.min(...ys)).toBeCloseTo(-20);
  });
});
