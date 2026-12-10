import { describe, expect, it } from "vitest";
import { isEmailAllowed } from "./emailDomain";

describe("isEmailAllowed", () => {
  it.each([
    ["未設定", undefined],
    ["空文字", ""],
    ["空白とカンマだけ", " , "],
  ])("制限なし (%s) ならどのメールも許可する", (_label, allowed) => {
    expect(isEmailAllowed("a@anything.org", allowed)).toBe(true);
    expect(isEmailAllowed("no-at-sign", allowed)).toBe(true);
  });

  it.each([
    ["完全一致", "a@example.com", "example.com", true],
    ["メール側の大文字小文字を無視", "A@Example.COM", "example.com", true],
    ["設定側の大文字小文字を無視", "a@example.com", "EXAMPLE.com", true],
    ["設定の空白を無視", "a@example.com", "  example.com  ", true],
    ["設定の先頭の @ を無視", "a@example.com", "@example.com", true],
    ["複数ドメインの 2 つ目", "a@example.co.jp", "example.com, example.co.jp", true],
    ["空の項目を無視", "a@example.com", ",example.com,,", true],
    ["別ドメイン", "a@other.org", "example.com", false],
    ["サブドメインは許可しない", "a@sub.example.com", "example.com", false],
    ["末尾が同じ別ドメインは許可しない", "a@evilexample.com", "example.com", false],
    ["先頭が同じ別ドメインは許可しない", "a@example.com.evil.org", "example.com", false],
    ["ローカル部にドメインがあっても許可しない", "example.com@evil.org", "example.com", false],
    ["最後の @ より後ろを見る", "example.com@evil.org@evil.org", "example.com", false],
    ["最後の @ より後ろが一致すれば許可する", "a@evil.org@example.com", "example.com", true],
    ["@ が無いメールは拒否する", "example.com", "example.com", false],
  ])("%s", (_label, email, allowed, expected) => {
    expect(isEmailAllowed(email, allowed)).toBe(expected);
  });
});
