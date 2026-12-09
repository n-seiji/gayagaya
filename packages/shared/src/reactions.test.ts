import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { REACTIONS, createReactionRequestSchema, isReactionId } from "./index";

describe("リアクションの種類", () => {
  it("rocket は 🚀 (打ち上げ) として一覧と判定に含まれる", () => {
    expect(REACTIONS).toContainEqual({ id: "rocket", emoji: "🚀", meaning: "Rocket" });
    expect(isReactionId("rocket")).toBe(true);
  });

  it("rocket の回数はリアクションのリクエストとして受け付けられる", () => {
    const result = v.safeParse(createReactionRequestSchema, { counts: { rocket: 2 } });
    expect(result.success).toBe(true);
    if (result.success) expect(result.output.counts).toEqual({ rocket: 2 });
  });
});
