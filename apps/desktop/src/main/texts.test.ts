import { describe, expect, it } from "vitest";
import { mainDictionaries, mainTextsFor } from "./texts";

describe("mainTextsFor", () => {
  it("端末の言語が日本語 (ja-JP) なら日本語の辞書を使う", () => {
    expect(mainTextsFor(["ja-JP", "en-US"])).toBe(mainDictionaries.ja);
    expect(mainDictionaries.ja.checkForUpdates).toBe("アップデートを確認…");
  });

  it.each([[["en-US"]], [["de-DE"]], [[]]])("それ以外 (%j) は英語の辞書を使う", (languages) => {
    expect(mainTextsFor(languages)).toBe(mainDictionaries.en);
  });
});
