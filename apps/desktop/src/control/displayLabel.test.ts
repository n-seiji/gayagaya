import { describe, expect, it } from "vitest";
import type { DisplayInfo } from "../shared/types";
import { displayLabel } from "./displayLabel";

const texts = {
  displayFallback: (number: number, size: string) => `ディスプレイ ${number} (${size})`,
  primaryDisplayMark: "メイン",
};

const info = (name: string, primary = false): DisplayInfo => ({
  id: 1,
  name,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  primary,
});

describe("displayLabel", () => {
  it("名前があればそれに解像度を添える", () => {
    expect(displayLabel(info("DELL U2720Q"), 0, texts)).toBe("DELL U2720Q (1920×1080)");
  });

  it("名前が空なら、並びの番号で呼ぶ", () => {
    expect(displayLabel(info(""), 1, texts)).toBe("ディスプレイ 2 (1920×1080)");
  });

  it("プライマリには印を付ける", () => {
    expect(displayLabel(info("", true), 0, texts)).toBe("ディスプレイ 1 (1920×1080) メイン");
  });
});
