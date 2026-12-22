import { describe, expect, it } from "vitest";
import { SHORTCUT_COOLDOWN_MS, shouldAcceptShortcut } from "./quizShortcut";

describe("shouldAcceptShortcut", () => {
  it("まだ進めていなければ受け付ける", () => {
    expect(shouldAcceptShortcut(0, 1_000_000)).toBe(true);
  });

  it("前に進めてから間隔の内なら受け付けない。ちょうど間隔が過ぎたら受け付ける", () => {
    expect(shouldAcceptShortcut(10_000, 10_000 + SHORTCUT_COOLDOWN_MS - 1)).toBe(false);
    expect(shouldAcceptShortcut(10_000, 10_000 + SHORTCUT_COOLDOWN_MS)).toBe(true);
  });
});
