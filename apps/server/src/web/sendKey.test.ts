import { describe, expect, it } from "vitest";
import { isSendKey } from "./sendKey";

describe("isSendKey", () => {
  it("変換中でない Enter は送る", () => {
    expect(isSendKey({ key: "Enter", isComposing: false, keyCode: 13 })).toBe(true);
  });

  it("変換中の Enter は送らない", () => {
    expect(isSendKey({ key: "Enter", isComposing: true, keyCode: 13 })).toBe(false);
  });

  it("isComposing が false でも keyCode 229 の Enter は送らない (Safari)", () => {
    expect(isSendKey({ key: "Enter", isComposing: false, keyCode: 229 })).toBe(false);
  });

  it("Enter 以外のキーは送らない", () => {
    expect(isSendKey({ key: "a", isComposing: false, keyCode: 65 })).toBe(false);
  });
});
