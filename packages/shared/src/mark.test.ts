import { describe, expect, it } from "vitest";
import { MARK } from "./mark";

const TONES = ["yellow", "coral", "mint", "ink"];

describe("MARK", () => {
  it("viewBox は正で、画面の枠と観客の頭と腕の先が収まる", () => {
    const { viewBox, screen, audience } = MARK;
    expect(viewBox.width).toBeGreaterThan(0);
    expect(viewBox.height).toBeGreaterThan(0);
    const right = viewBox.x + viewBox.width;
    const bottom = viewBox.y + viewBox.height;
    expect(screen.x - screen.strokeWidth / 2).toBeGreaterThanOrEqual(viewBox.x);
    expect(screen.x + screen.width + screen.strokeWidth / 2).toBeLessThanOrEqual(right);
    expect(screen.y - screen.strokeWidth / 2).toBeGreaterThanOrEqual(viewBox.y);
    for (const { head } of audience) {
      expect(head.cx - head.r).toBeGreaterThanOrEqual(viewBox.x);
      expect(head.cx + head.r).toBeLessThanOrEqual(right);
      expect(head.cy + head.r).toBeLessThan(bottom);
    }
    for (const { arms } of audience) {
      for (const [x] of arms?.d.matchAll(/(?<=[ML])-?[\d.]+/g) ?? []) {
        expect(Number(x)).toBeGreaterThanOrEqual(viewBox.x);
        expect(Number(x)).toBeLessThanOrEqual(right);
      }
    }
  });

  it("画面の下に、観客が 4 人いて、腕を上げているのは 2 人だけ", () => {
    const { screen, audience } = MARK;
    expect(audience).toHaveLength(4);
    expect(audience.filter(({ arms }) => arms)).toHaveLength(2);
    for (const { head } of audience)
      expect(head.cy - head.r).toBeGreaterThan(screen.y + screen.height);
    const xs = audience.map(({ head }) => head.cx);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
  });

  it("コメントは 3 行で、棒は画面の中の縦の範囲に収まり、左端も画面の中にある", () => {
    const { screen, rows } = MARK;
    expect(rows).toHaveLength(3);
    for (const { parts } of rows) {
      expect(parts.length).toBeGreaterThan(0);
      for (const part of parts) {
        if (part.kind !== "bar") continue;
        expect(part.width).toBeGreaterThan(0);
        expect(part.height).toBeGreaterThan(0);
        expect(part.x).toBeGreaterThan(screen.x);
        expect(part.y).toBeGreaterThan(screen.y);
        expect(part.y + part.height).toBeLessThan(screen.y + screen.height);
      }
    }
  });

  it("色の役割は 4 つのどれかで、黄・珊瑚・ミントと文字色がすべて使われる", () => {
    const used = new Set<string>([
      ...MARK.rows.flatMap(({ parts }) => parts.map(({ tone }) => tone)),
      ...MARK.audience.map(({ tone }) => tone),
    ]);
    for (const tone of used) expect(TONES).toContain(tone);
    expect([...used].sort()).toEqual([...TONES].sort());
  });
});
