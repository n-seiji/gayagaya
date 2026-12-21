import { env, runInDurableObject } from "cloudflare:test";
import type { CreateCommentInput, SealedBody } from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import { CommentQueue } from "./commentQueue";

/** キューは封の中身を見ず、そのまま預かるだけ。短い目印を封の代わりに使う。 */
const input = (body: string): CreateCommentInput => ({
  body: body as SealedBody,
  direction: "rtl",
  flowSpeed: "normal",
  textSize: "medium",
  clientId: crypto.randomUUID(),
});

const withQueue = <T>(maxQueued: number, run: (queue: CommentQueue) => T): Promise<T> =>
  runInDurableObject(
    env.ROOM.getByName(`queue-test-${crypto.randomUUID()}`),
    (_instance, state) => {
      const queue = new CommentQueue(state.storage.sql, maxQueued);
      queue.init();
      return run(queue);
    },
  );

const user = { id: "u1", name: "たろう" };

describe("CommentQueue", () => {
  it("上限を超えたら古いコメントから捨てる (seq は戻らない)", async () => {
    const result = await withQueue(3, (queue) => {
      for (const body of ["1", "2", "3", "4", "5"]) queue.enqueue(user, input(body), 0);
      return queue.list().map((comment) => [comment.body, comment.seq]);
    });
    expect(result).toEqual([
      ["3", 3],
      ["4", 4],
      ["5", 5],
    ]);
  });

  it("ack した seq 以下を消し、ack 後に捨てても seq は再利用しない", async () => {
    const result = await withQueue(10, (queue) => {
      for (const body of ["1", "2", "3"]) queue.enqueue(user, input(body), 0);
      queue.ack(3);
      const next = queue.enqueue(user, input("4"), 0);
      return { next: next.seq, left: queue.list().map((comment) => comment.body) };
    });
    expect(result).toEqual({ next: 4, left: ["4"] });
  });

  it("clientId で預かり中のコメントを引ける。ack 後は引けない", async () => {
    const result = await withQueue(10, (queue) => {
      const request = input("1");
      const stored = queue.enqueue(user, request, 0);
      const before = queue.findByClientId(request.clientId);
      queue.ack(stored.seq);
      return { same: before?.id === stored.id, after: queue.findByClientId(request.clientId) };
    });
    expect(result).toEqual({ same: true, after: null });
  });

  it("大きさを預かって、そのまま返す", async () => {
    const result = await withQueue(10, (queue) => {
      const stored = queue.enqueue(user, { ...input("1"), textSize: "large" }, 0);
      return { stored: stored.textSize, listed: queue.list().map((comment) => comment.textSize) };
    });
    expect(result).toEqual({ stored: "large", listed: ["large"] });
  });

  it("大きさの列を足す前に作ったテーブルにも、列を足して預かれる (前のコメントは medium として読む)", async () => {
    const result = await runInDurableObject(
      env.ROOM.getByName(`queue-test-${crypto.randomUUID()}`),
      (_instance, state) => {
        const sql = state.storage.sql;
        // 列を足す前の init() が作っていたテーブル。
        sql.exec(`
          CREATE TABLE comments (
            seq INTEGER PRIMARY KEY AUTOINCREMENT,
            id TEXT NOT NULL,
            client_id TEXT NOT NULL UNIQUE,
            user_id TEXT NOT NULL,
            user_name TEXT NOT NULL,
            body TEXT NOT NULL,
            direction TEXT NOT NULL,
            superchat_amount INTEGER,
            flow_speed TEXT NOT NULL,
            created_at INTEGER NOT NULL
          )
        `);
        sql.exec(
          "INSERT INTO comments (id, client_id, user_id, user_name, body, direction, superchat_amount, flow_speed, created_at) " +
            "VALUES ('old', 'c-old', 'u1', 'たろう', '0', 'rtl', NULL, 'normal', 0)",
        );
        const queue = new CommentQueue(sql, 10);
        queue.enqueue(user, { ...input("1"), textSize: "small" }, 0);
        return queue
          .list()
          .map((comment) => [comment.id === "old" ? "old" : "new", comment.textSize]);
      },
    );
    expect(result).toEqual([
      ["old", "medium"],
      ["new", "small"],
    ]);
  });

  it("テーブルの無い (存在しない) ルームでは、確かめてもテーブルを作らない", async () => {
    const tables = await runInDurableObject(
      env.ROOM.getByName(`queue-test-${crypto.randomUUID()}`),
      (_instance, state) => {
        const queue = new CommentQueue(state.storage.sql, 10);
        expect(() => queue.list()).toThrow();
        return state.storage.sql
          .exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'comments'")
          .toArray().length;
      },
    );
    expect(tables).toBe(0);
  });
});
