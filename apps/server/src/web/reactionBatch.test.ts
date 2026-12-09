import { describe, expect, it } from "vitest";
import { createReactionBatch } from "./reactionBatch";

describe("createReactionBatch", () => {
  it("種類ごとに数えて、取り出すと空に戻る", () => {
    const batch = createReactionBatch(10);
    batch.add("clap");
    batch.add("clap");
    batch.add("heart");

    expect(batch.drain()).toEqual({ clap: 2, heart: 1 });
    expect(batch.drain()).toBeUndefined();
  });

  it("合計の上限を超えた分は捨てて、次の 1 秒へ持ち越さない", () => {
    const batch = createReactionBatch(3);
    const accepted = ["clap", "clap", "laugh", "laugh", "clap"].map((id) =>
      batch.add(id as "clap" | "laugh"),
    );

    expect(accepted).toEqual([true, true, true, false, false]);
    expect(batch.drain()).toEqual({ clap: 2, laugh: 1 });
    expect(batch.add("clap")).toBe(true);
  });
});
