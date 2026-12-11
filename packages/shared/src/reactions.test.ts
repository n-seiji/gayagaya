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

  it("一覧のどのリアクションも、回数をリクエストとして送れる", () => {
    for (const { id } of REACTIONS) {
      expect(v.safeParse(createReactionRequestSchema, { counts: { [id]: 1 } }).success).toBe(true);
    }
  });

  it("id と絵文字は重ならない", () => {
    expect(new Set(REACTIONS.map(({ id }) => id)).size).toBe(REACTIONS.length);
    expect(new Set(REACTIONS.map(({ emoji }) => emoji)).size).toBe(REACTIONS.length);
  });
});
