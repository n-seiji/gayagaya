import { describe, expect, it } from "vitest";
import { controlDictionaries, controlTextsFor } from "./texts";

describe("controlTextsFor", () => {
  it("端末の言語が日本語 (ja-JP) なら日本語の辞書を使う", () => {
    expect(controlTextsFor(["ja-JP", "en-US"])).toBe(controlDictionaries.ja);
    expect(controlDictionaries.ja.createRoom).toBe("ルームを作る");
    expect(controlDictionaries.ja.startQuestionNumber(3)).toBe("問題 3 を出す");
  });

  it.each([[["en-US"]], [["ko-KR"]], [[]]])("それ以外 (%j) は英語の辞書を使う", (languages) => {
    expect(controlTextsFor(languages)).toBe(controlDictionaries.en);
  });

  it("日本語の辞書は、英語と同じ文を残していない (訳し漏れの目印)", () => {
    const same = Object.entries(controlDictionaries.en).filter(
      ([key, value]) =>
        typeof value === "string" &&
        value === (controlDictionaries.ja as Record<string, unknown>)[key],
    );
    expect(same).toEqual([]);
  });
});
