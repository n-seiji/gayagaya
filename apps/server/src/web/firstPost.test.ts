import {
  MAX_COMMENT_BODY_CHARS,
  NICKNAME_MAX_CHARS,
  codePointLength,
  createCommentRequestSchema,
  joinRequestSchema,
} from "@gayagaya/shared";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { FIRST_POST_TEMPLATES, createNudge, pickFirstLine } from "./firstPost";

const CLIENT_ID = "ce622bd8-4635-4a9e-850a-644da0ee6020";
const NICKNAMES = [
  "Seiji",
  "せいじ",
  "مريم",
  "A".repeat(NICKNAME_MAX_CHARS),
  "あ".repeat(NICKNAME_MAX_CHARS),
  "😀".repeat(NICKNAME_MAX_CHARS),
];

const lineFor = (index: number, nickname: string): string =>
  pickFirstLine(() => (index + 0.5) / FIRST_POST_TEMPLATES.length, nickname);

describe("pickFirstLine", () => {
  it("乱数が 0 なら先頭、1 に近ければ末尾の言い回しを選ぶ", () => {
    expect(pickFirstLine(() => 0, "Seiji")).toBe(FIRST_POST_TEMPLATES[0]?.("Seiji"));
    expect(pickFirstLine(() => 0.999999, "Seiji")).toBe(FIRST_POST_TEMPLATES.at(-1)?.("Seiji"));
  });

  it("どの言い回しも、ニックネームを含み、互いに違う文になる", () => {
    const lines = FIRST_POST_TEMPLATES.map((_, index) => lineFor(index, "Seiji"));
    for (const line of lines) expect(line).toContain("Seiji");
    expect(new Set(lines).size).toBe(FIRST_POST_TEMPLATES.length);
  });

  it("どの言い回しも、どのニックネームでも、サーバーの検証を通り、上限内で、そのまま送れる", () => {
    for (const nickname of NICKNAMES) {
      expect(v.safeParse(joinRequestSchema, { nickname }).success).toBe(true);
      for (const index of FIRST_POST_TEMPLATES.keys()) {
        const body = lineFor(index, nickname);
        expect(body.trim()).toBe(body);
        expect(codePointLength(body)).toBeLessThanOrEqual(MAX_COMMENT_BODY_CHARS);
        const parsed = v.safeParse(createCommentRequestSchema, { body, clientId: CLIENT_ID });
        expect(parsed.success, body).toBe(true);
      }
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
