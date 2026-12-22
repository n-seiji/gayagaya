import {
  MAX_COMMENT_BODY_CHARS,
  NICKNAME_MAX_CHARS,
  codePointLength,
  commentTextSchema,
  joinRequestSchema,
} from "@gayagaya/shared";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { createNudge } from "./firstPost";
import { dictionaries } from "./texts";

const NICKNAMES = [
  "Seiji",
  "せいじ",
  "مريم",
  "A".repeat(NICKNAME_MAX_CHARS),
  "あ".repeat(NICKNAME_MAX_CHARS),
  "😀".repeat(NICKNAME_MAX_CHARS),
];

describe("最初の 1 通の到着の一言", () => {
  it("画面の言語の一言に、ニックネームを入れる", () => {
    expect(dictionaries.ja.firstLine("せいじ")).toBe("せいじ参戦！");
    expect(dictionaries.en.firstLine("Seiji")).toBe("Seiji has entered the chat");
  });

  it("どの言語でも、どのニックネームでも、本文の検証を通り、上限内で、そのまま送れる", () => {
    for (const nickname of NICKNAMES) {
      expect(v.safeParse(joinRequestSchema, { nickname }).success).toBe(true);
      for (const texts of Object.values(dictionaries)) {
        const body = texts.firstLine(nickname);
        expect(body.trim()).toBe(body);
        expect(codePointLength(body)).toBeLessThanOrEqual(MAX_COMMENT_BODY_CHARS);
        expect(v.safeParse(commentTextSchema, body).success, body).toBe(true);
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
