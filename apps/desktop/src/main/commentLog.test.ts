import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Comment } from "@gayagaya/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ackSeq, openCommentLog } from "./commentLog";

const comment = (seq: number, overrides: Partial<Comment> = {}): Comment => ({
  id: `c-${seq}`,
  body: `コメント ${seq}`,
  direction: "rtl",
  superchatAmount: null,
  flowSpeed: "normal",
  textSize: "medium",
  seq,
  createdAt: seq * 1000,
  user: { id: "u-1", name: "Aさん" },
  ...overrides,
});

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "gayagaya-log-"));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

const file = (): string => path.join(dir, "rooms", "room-1.ndjson");
const lines = async (): Promise<string[]> =>
  (await fs.readFile(file(), "utf8")).split("\n").filter(Boolean);

describe("ackSeq", () => {
  it("届いたコメントのうち一番大きい seq を返す (順不同でも、番号が飛んでいても)", () => {
    expect(ackSeq([comment(1), comment(2), comment(3)], 0)).toBe(3);
    expect(ackSeq([comment(3), comment(1), comment(2)], 0)).toBe(3);
    expect(ackSeq([comment(1), comment(2), comment(5)], 0)).toBe(5);
  });

  it("既に確認した seq 以下しか無ければ、何も返さない", () => {
    expect(ackSeq([comment(2), comment(3)], 3)).toBeNull();
    expect(ackSeq([], 0)).toBeNull();
    expect(ackSeq([comment(2), comment(7)], 3)).toBe(7);
  });
});

describe("コメントの記録", () => {
  it("1 行 1 コメントで追記し、追加したコメントだけを返す", async () => {
    const log = await openCommentLog(file());
    const added = await log.append([comment(1), comment(2)]);
    expect(added.map((c) => c.id)).toEqual(["c-1", "c-2"]);
    expect(await lines()).toHaveLength(2);
    expect(log.comments().map((c) => c.id)).toEqual(["c-1", "c-2"]);
  });

  it("同じ id は二重に書かず、追加なしなら空を返す", async () => {
    const log = await openCommentLog(file());
    await log.append([comment(1), comment(2)]);
    const added = await log.append([comment(2), comment(3), comment(3)]);
    expect(added.map((c) => c.id)).toEqual(["c-3"]);
    expect(await log.append([comment(1)])).toEqual([]);
    expect(await lines()).toHaveLength(3);
  });

  it("開き直すと、書いたコメントがそのまま読める", async () => {
    const first = await openCommentLog(file());
    await first.append([comment(1, { superchatAmount: 10000 }), comment(2)]);
    const reopened = await openCommentLog(file());
    expect(reopened.comments()).toEqual(first.comments());
    expect(await reopened.append([comment(2)])).toEqual([]);
  });

  it("ファイルが無ければ空で始まる", async () => {
    const log = await openCommentLog(file());
    expect(log.comments()).toEqual([]);
  });

  it("削除するとファイルから消え、他のコメントは残る", async () => {
    const log = await openCommentLog(file());
    await log.append([comment(1), comment(2), comment(3)]);
    await log.remove("c-2");
    expect(log.comments().map((c) => c.id)).toEqual(["c-1", "c-3"]);
    expect((await openCommentLog(file())).comments().map((c) => c.id)).toEqual(["c-1", "c-3"]);
    expect((await fs.readdir(path.dirname(file()))).sort()).toEqual([
      "room-1.ndjson",
      "room-1.ndjson.deleted",
    ]);
  });

  it("壊れた行は読み飛ばして、ほかを読む", async () => {
    await fs.mkdir(path.dirname(file()), { recursive: true });
    await fs.writeFile(
      file(),
      [
        JSON.stringify(comment(1)),
        "{not json",
        JSON.stringify({ id: "x", body: 1 }),
        JSON.stringify(comment(2)),
        "",
      ].join("\n"),
    );
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const log = await openCommentLog(file());
    expect(log.comments().map((c) => c.id)).toEqual(["c-1", "c-2"]);
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });

  it("続けて呼んでも、書き込みは順に行われる", async () => {
    const log = await openCommentLog(file());
    await Promise.all([log.append([comment(1)]), log.append([comment(2)]), log.remove("c-1")]);
    expect(log.comments().map((c) => c.id)).toEqual(["c-2"]);
    expect(await lines()).toHaveLength(1);
  });

  it("最後の行が途中で切れていても、その後に追記したコメントは次の起動で全部読める", async () => {
    await fs.mkdir(path.dirname(file()), { recursive: true });
    const torn = JSON.stringify(comment(9)).slice(0, 20);
    await fs.writeFile(file(), `${JSON.stringify(comment(1))}\n${torn}`);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const log = await openCommentLog(file());
    await log.append([comment(2)]);
    await log.append([comment(3)]);

    const reopened = await openCommentLog(file());
    expect(reopened.comments().map((c) => c.id)).toEqual(["c-1", "c-2", "c-3"]);
    expect(await fs.readFile(file(), "utf8")).not.toContain(torn);
    // 切れた行を捨てたことを 1 行だけ知らせる (起動時の読み飛ばしの記録とは別)。
    expect(errorSpy.mock.calls.filter(([m]) => String(m).includes("途中で切れた"))).toHaveLength(1);
  });

  it("改行で終わるファイルには手を入れない", async () => {
    await fs.mkdir(path.dirname(file()), { recursive: true });
    const text = `${JSON.stringify(comment(1))}\n`;
    await fs.writeFile(file(), text);
    await openCommentLog(file());
    expect(await fs.readFile(file(), "utf8")).toBe(text);
  });

  it("消したコメントは、同じ id で届いても加えず、開き直しても戻らない", async () => {
    const log = await openCommentLog(file());
    await log.append([comment(1), comment(2)]);
    await log.remove("c-1");

    expect(await log.append([comment(1), comment(3)])).toEqual([comment(3)]);
    const reopened = await openCommentLog(file());
    expect(reopened.comments().map((c) => c.id)).toEqual(["c-2", "c-3"]);
    expect(await reopened.append([comment(1)])).toEqual([]);
  });

  it("消す記録だけが残って本文の書き直しが済んでいなくても、開き直せば消えている", async () => {
    const log = await openCommentLog(file());
    await log.append([comment(1), comment(2)]);
    await fs.writeFile(`${file()}.deleted`, "\nc-1\n");
    expect((await openCommentLog(file())).comments().map((c) => c.id)).toEqual(["c-2"]);
  });
});
