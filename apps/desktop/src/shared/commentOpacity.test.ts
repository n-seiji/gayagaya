import { describe, expect, it } from "vitest";
import { commentOpacity } from "./commentOpacity";

describe("commentOpacity", () => {
  it("See-through なら 0.2、そうでなければ 1", () => {
    expect(commentOpacity(true)).toBe(0.2);
    expect(commentOpacity(false)).toBe(1);
  });
});
