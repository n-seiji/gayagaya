import { describe, expect, it } from "vitest";
import { overlaySoundEnabled } from "./overlaySound";

describe("overlaySoundEnabled", () => {
  it.each([
    [true, true, true],
    [true, false, false],
    [false, true, false],
    [false, false, false],
  ])("Sound=%s、窓が見える=%s のとき %s", (soundOn, visible, expected) => {
    expect(overlaySoundEnabled(soundOn, visible)).toBe(expected);
  });
});
