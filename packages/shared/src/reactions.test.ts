import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { REACTIONS, participantMessageSchema, isReactionId } from "./index";

describe("リアクションの種類", () => {
  it("rocket は 🚀 (打ち上げ) として一覧と判定に含まれる", () => {
    expect(REACTIONS).toContainEqual({ id: "rocket", emoji: "🚀", meaning: "Rocket" });
    expect(isReactionId("rocket")).toBe(true);
  });

  it("rocket の回数は参加者のメッセージとして受け付けられる", () => {
    const result = v.safeParse(participantMessageSchema, {
      type: "reactions",
      counts: { rocket: 2 },
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.output).toEqual({ type: "reactions", counts: { rocket: 2 } });
  });

  it("一覧のどのリアクションも、回数をメッセージとして送れる", () => {
    for (const { id } of REACTIONS) {
      expect(
        v.safeParse(participantMessageSchema, { type: "reactions", counts: { [id]: 1 } }).success,
      ).toBe(true);
    }
  });

  it("id と絵文字は重ならない", () => {
    expect(new Set(REACTIONS.map(({ id }) => id)).size).toBe(REACTIONS.length);
    expect(new Set(REACTIONS.map(({ emoji }) => emoji)).size).toBe(REACTIONS.length);
  });
});
