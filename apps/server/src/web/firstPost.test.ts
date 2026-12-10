import { MAX_COMMENT_BODY_CHARS, codePointLength } from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import { FIRST_POST_LINES, createNudge, pickFirstLine } from "./firstPost";

describe("pickFirstLine", () => {
  it("乱数が 0 なら先頭、1 に近ければ末尾を選ぶ", () => {
    expect(pickFirstLine(() => 0)).toBe(FIRST_POST_LINES[0]);
    expect(pickFirstLine(() => 0.999999)).toBe(FIRST_POST_LINES.at(-1));
  });

  it("どの行も乱数しだいで選ばれる", () => {
    const picked = FIRST_POST_LINES.map((_, index) =>
      pickFirstLine(() => (index + 0.5) / FIRST_POST_LINES.length),
    );
    expect(picked).toEqual([...FIRST_POST_LINES]);
  });

  it("どの行もそのまま送れる (空でなく、前後に空白が無く、文字数の上限内)", () => {
    for (const line of FIRST_POST_LINES) {
      expect(line.trim()).toBe(line);
      expect(line).not.toBe("");
      expect(codePointLength(line)).toBeLessThanOrEqual(MAX_COMMENT_BODY_CHARS);
    }
  });
});

describe("createNudge", () => {
  it("最初は出ていて、消すと 1 度だけ知らせる", () => {
    const changes: boolean[] = [];
    const nudge = createNudge((active) => changes.push(active));

    expect(nudge.isActive()).toBe(true);
    nudge.dismiss();
    nudge.dismiss();

    expect(nudge.isActive()).toBe(false);
    expect(changes).toEqual([false]);
  });
});
