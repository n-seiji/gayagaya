import { describe, expect, it } from "vitest";
import { SHORTCUT_COOLDOWN_MS, shouldAcceptShortcut } from "./quizShortcut";

describe("shouldAcceptShortcut", () => {
  it("まだ進めていなければ受け付ける", () => {
    // 単調時計は起動からの経過なので、最初の押下が間隔より早くても受け付ける。
    expect(shouldAcceptShortcut(undefined, 100)).toBe(true);
  });

  it("前に進めてから間隔の内なら受け付けない。ちょうど間隔が過ぎたら受け付ける", () => {
    expect(shouldAcceptShortcut(10_000, 10_000 + SHORTCUT_COOLDOWN_MS - 1)).toBe(false);
    expect(shouldAcceptShortcut(10_000, 10_000 + SHORTCUT_COOLDOWN_MS)).toBe(true);
  });
});
