import { describe, expect, it } from "vitest";
import { visibleHeightPx } from "./viewport";

describe("visibleHeightPx", () => {
  it("窓がメニューバーの下へ押し下げられたぶん、下端を画面の内側で切る", () => {
    expect(
      visibleHeightPx({ displayTop: 0, screenY: 39, innerHeight: 1329, screenHeight: 1329 }),
    ).toBe(1290);
  });

  it("窓が画面に収まっていれば窓の高さのまま", () => {
    expect(
      visibleHeightPx({ displayTop: 0, screenY: 0, innerHeight: 900, screenHeight: 900 }),
    ).toBe(900);
    expect(
      visibleHeightPx({ displayTop: 0, screenY: 100, innerHeight: 400, screenHeight: 900 }),
    ).toBe(400);
  });

  it("窓が画面の外にあるときや壊れた値では、窓の高さに戻す", () => {
    expect(
      visibleHeightPx({ displayTop: 0, screenY: 1297, innerHeight: 1290, screenHeight: 1329 }),
    ).toBe(1290);
    expect(
      visibleHeightPx({ displayTop: 0, screenY: Number.NaN, innerHeight: 800, screenHeight: 900 }),
    ).toBe(800);
  });

  it.each([-1080, 1080, 200])(
    "ディスプレイの上端が y=%i でも、上端からの距離で見切れを測る",
    (displayTop) => {
      expect(
        visibleHeightPx({
          displayTop,
          screenY: displayTop + 39,
          innerHeight: 1080,
          screenHeight: 1080,
        }),
      ).toBe(1041);
    },
  );
});
