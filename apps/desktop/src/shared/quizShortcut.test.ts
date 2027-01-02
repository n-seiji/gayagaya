import { describe, expect, it } from "vitest";
import {
  SHORTCUT_COOLDOWN_MS,
  shortcutBaseAfterQuizChange,
  shouldAcceptShortcut,
} from "./quizShortcut";
import type { QuizState } from "./types";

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

describe("shortcutBaseAfterQuizChange", () => {
  const idle: QuizState = { kind: "idle" };
  const opening: QuizState = { kind: "opening" };
  const open = (answerCount: number): QuizState => ({
    kind: "open",
    closesAt: 1,
    durationMs: 30_000,
    answerCount,
  });

  it("出題中以外から出題中になったとき、入口を問わず、その時刻を起点にする", () => {
    expect(shortcutBaseAfterQuizChange(undefined, idle, open(0), 500)).toBe(500);
    expect(shortcutBaseAfterQuizChange(100, opening, open(0), 500)).toBe(500);
    expect(shortcutBaseAfterQuizChange(100, { kind: "revealed" }, open(0), 500)).toBe(500);
  });

  it("回答数の更新や、出題中以外どうしの変化では起点を延ばさない", () => {
    expect(shortcutBaseAfterQuizChange(100, open(0), open(3), 500)).toBe(100);
    expect(shortcutBaseAfterQuizChange(100, idle, opening, 500)).toBe(100);
    expect(
      shortcutBaseAfterQuizChange(undefined, open(2), { kind: "revealed" }, 500),
    ).toBeUndefined();
  });
});
