import { describe, expect, it } from "vitest";
import { visibleHeightPx } from "./viewport";

describe("visibleHeightPx", () => {
  it("窓がメニューバーの下へ押し下げられたぶん、下端を画面の内側で切る", () => {
    expect(visibleHeightPx({ screenY: 39, innerHeight: 1329, screenHeight: 1329 })).toBe(1290);
  });

  it("窓が画面に収まっていれば窓の高さのまま", () => {
    expect(visibleHeightPx({ screenY: 0, innerHeight: 900, screenHeight: 900 })).toBe(900);
    expect(visibleHeightPx({ screenY: 100, innerHeight: 400, screenHeight: 900 })).toBe(400);
  });

  it("窓が画面の外にあるときや壊れた値では、窓の高さに戻す", () => {
    expect(visibleHeightPx({ screenY: 1297, innerHeight: 1290, screenHeight: 1329 })).toBe(1290);
    expect(visibleHeightPx({ screenY: Number.NaN, innerHeight: 800, screenHeight: 900 })).toBe(800);
  });
});
