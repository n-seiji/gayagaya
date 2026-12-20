import { describe, expect, it } from "vitest";
import { dictionaries, textsFor } from "./texts";

describe("textsFor", () => {
  it("端末の言語が日本語 (ja-JP) なら日本語の辞書を使う", () => {
    expect(textsFor(["ja-JP", "en-US"])).toBe(dictionaries.ja);
    expect(dictionaries.ja.formTitle).toBe("コメントを送る");
    expect(dictionaries.ja.charsLeft(5)).toContain("5");
  });

  it.each([[["en-US"]], [["fr-FR"]], [[]]])("それ以外 (%j) は英語の辞書を使う", (languages) => {
    expect(textsFor(languages)).toBe(dictionaries.en);
  });

  it("日本語の辞書は、英語と同じ文を残していない (訳し漏れの目印)", () => {
    // 訳さない文 (ブランド名や固有名詞) だけが同じになってよい。今は無い。
    const same = Object.entries(dictionaries.en).filter(
      ([key, value]) =>
        typeof value === "string" && value === (dictionaries.ja as Record<string, unknown>)[key],
    );
    expect(same).toEqual([]);
  });
});
