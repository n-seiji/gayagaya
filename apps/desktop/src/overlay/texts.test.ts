import { describe, expect, it } from "vitest";
import { overlayDictionaries, overlayTextsFor } from "./texts";

describe("overlayTextsFor", () => {
  it("端末の言語が日本語 (ja-JP) なら日本語の辞書を使う", () => {
    expect(overlayTextsFor(["ja-JP", "en-US"])).toBe(overlayDictionaries.ja);
    expect(overlayDictionaries.ja.quizCorrectAnswer("B")).toBe("正解: B");
    expect(overlayDictionaries.ja.quizMoreWinners(3)).toContain("3");
  });

  it.each([[["en-US"]], [["zh-CN"]], [[]]])("それ以外 (%j) は英語の辞書を使う", (languages) => {
    expect(overlayTextsFor(languages)).toBe(overlayDictionaries.en);
    expect(overlayDictionaries.en.quizMoreWinners(3)).toBe("+3 more");
  });

  it("日本語の辞書は、英語と同じ文を残していない (訳し漏れの目印)", () => {
    const same = Object.entries(overlayDictionaries.en).filter(
      ([key, value]) =>
        typeof value === "string" &&
        value === (overlayDictionaries.ja as Record<string, unknown>)[key],
    );
    expect(same).toEqual([]);
  });
});
