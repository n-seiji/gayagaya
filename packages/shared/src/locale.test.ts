import { describe, expect, it } from "vitest";
import { pickLocale } from "./locale";

describe("pickLocale", () => {
  it.each([[["ja"]], [["ja-JP"]], [["ja-JP", "en-US"]], [["JA-jp"]]])(
    "最初の言語が日本語なら ja (%j)",
    (languages) => {
      expect(pickLocale(languages)).toBe("ja");
    },
  );

  it.each([[["en-US"]], [["en-US", "ja"]], [["fr"]], [["jam"]], [[]]])(
    "それ以外と、言語が無いときは en (%j)",
    (languages) => {
      expect(pickLocale(languages)).toBe("en");
    },
  );
});
