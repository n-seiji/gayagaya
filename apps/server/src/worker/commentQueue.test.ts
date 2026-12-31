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

/** 実際のストレージが数える読み書きの行数を、キューを変えずに測る。カーソルは使い終わってから読む。 */
const counting = (sql: SqlStorage) => {
  let cursors: SqlStorageCursor<Record<string, SqlStorageValue>>[] = [];
  const wrapped = {
    exec: (query: string, ...bindings: unknown[]) => {
      const cursor = sql.exec(query, ...bindings);
      cursors = [...cursors, cursor];
      return cursor;
    },
  } as unknown as SqlStorage;
  return {
    sql: wrapped,
    reset: () => {
      cursors = [];
    },
    written: () => cursors.reduce((sum, cursor) => sum + cursor.rowsWritten, 0),
    read: () => cursors.reduce((sum, cursor) => sum + cursor.rowsRead, 0),
  };
};

const inRoom = <T>(run: (sql: SqlStorage) => T): Promise<T> =>
  runInDurableObject(env.ROOM.getByName(`queue-test-${crypto.randomUUID()}`), (_instance, state) =>
    run(state.storage.sql),
  );

/** 配備の時点で開いていたルームのテーブル (AUTOINCREMENT と UNIQUE、大きさの列あり)。 */
const createOldTable = (sql: SqlStorage): void => {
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
      text_size TEXT NOT NULL DEFAULT 'medium',
      created_at INTEGER NOT NULL
    )
  `);
};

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

  describe("行の読み書き", () => {
    it("1 件の追加で書く行は 1 行、ack で書く行も 1 行", async () => {
      const result = await inRoom((raw) => {
        const counter = counting(raw);
        const queue = new CommentQueue(counter.sql, 10);
        queue.init();
        const first = queue.enqueue(user, input("1"), 1_000);
        counter.reset();
        queue.enqueue(user, input("2"), 1_001);
        const enqueued = counter.written();
        counter.reset();
        // 1 件目までを受け取った: 消えるのは 1 行。
        queue.ack(first.seq);
        return { enqueued, acked: counter.written() };
      });
      expect(result.enqueued).toBe(1);
      expect(result.acked).toBe(1);
    });

    it("索引を読み込んだ後は、追加で読む行がキューの長さで増えない", async () => {
      const result = await inRoom((raw) => {
        const counter = counting(raw);
        const queue = new CommentQueue(counter.sql, 1_000);
        queue.init();
        queue.enqueue(user, input("0"), 1_000);
        counter.reset();
        queue.enqueue(user, input("small"), 1_001);
        const small = counter.read();
        for (let i = 0; i < 500; i += 1) queue.enqueue(user, input(String(i)), 1_002 + i);
        counter.reset();
        queue.enqueue(user, input("large"), 2_000);
        return { small, large: counter.read() };
      });
      expect(result.large).toBe(result.small);
      expect(result.large).toBeLessThanOrEqual(2);
    });

    it("上限で捨てるときも、書く行は追加 1 行と捨てる 1 行だけ", async () => {
      const written = await inRoom((raw) => {
        const counter = counting(raw);
        const queue = new CommentQueue(counter.sql, 2);
        queue.init();
        queue.enqueue(user, input("1"), 1_000);
        queue.enqueue(user, input("2"), 1_001);
        counter.reset();
        queue.enqueue(user, input("3"), 1_002);
        return counter.written();
      });
      expect(written).toBe(2);
    });
  });

  describe("seq の採番", () => {
    it("全部 ack した後も、同じインスタンスでは seq を再利用しない", async () => {
      const seqs = await withQueue(10, (queue) => {
        const a = queue.enqueue(user, input("1"), 1_000);
        const b = queue.enqueue(user, input("2"), 1_000);
        queue.ack(b.seq);
        const c = queue.enqueue(user, input("3"), 1_000);
        return [a.seq, b.seq, c.seq];
      });
      expect(seqs).toEqual([1_000, 1_001, 1_002]);
    });

    it("同じか前の時刻でも、直前の seq より大きくする", async () => {
      const seqs = await withQueue(10, (queue) =>
        [1_000, 1_000, 500, 1_000].map((now) => queue.enqueue(user, input("x"), now).seq),
      );
      expect(seqs).toEqual([1_000, 1_001, 1_002, 1_003]);
    });

    it("休止して新しいインスタンスになっても、全部 ack した後の seq は前より大きい", async () => {
      const result = await inRoom((sql) => {
        const before = new CommentQueue(sql, 10);
        before.init();
        const last = before.enqueue(user, input("1"), 1_000);
        before.ack(last.seq);
        const after = new CommentQueue(sql, 10);
        return { last: last.seq, next: after.enqueue(user, input("2"), 6_000).seq };
      });
      expect(result.next).toBeGreaterThan(result.last);
    });

    it("休止して新しいインスタンスになったとき、残っている最大の seq の続きから採る", async () => {
      const seqs = await inRoom((sql) => {
        const before = new CommentQueue(sql, 10);
        before.init();
        before.enqueue(user, input("1"), 1_000);
        before.enqueue(user, input("2"), 1_000);
        const after = new CommentQueue(sql, 10);
        // 時計が戻って見えても、残っているものより小さくならない。
        return [after.enqueue(user, input("3"), 10).seq];
      });
      expect(seqs).toEqual([1_002]);
    });
  });

  describe("索引", () => {
    it("新しいインスタンスでも clientId で預かり中のコメントを引ける。ack 後は引けない", async () => {
      const result = await inRoom((sql) => {
        const before = new CommentQueue(sql, 10);
        before.init();
        const request = input("1");
        const stored = before.enqueue(user, request, 1_000);
        const after = new CommentQueue(sql, 10);
        const found = after.findByClientId(request.clientId);
        after.ack(stored.seq);
        return {
          same: found?.id === stored.id && found.seq === stored.seq,
          gone: after.findByClientId(request.clientId),
          unknown: after.findByClientId("nobody"),
        };
      });
      expect(result).toEqual({ same: true, gone: null, unknown: null });
    });

    it("新しいインスタンスでも、上限を超えたぶんを古い方から捨てる", async () => {
      const result = await inRoom((sql) => {
        const before = new CommentQueue(sql, 3);
        before.init();
        const oldest = input("1");
        before.enqueue(user, oldest, 1_000);
        before.enqueue(user, input("2"), 1_001);
        before.enqueue(user, input("3"), 1_002);
        const after = new CommentQueue(sql, 3);
        after.enqueue(user, input("4"), 1_003);
        after.enqueue(user, input("5"), 1_004);
        return {
          left: after.list().map((comment) => comment.body),
          dropped: after.findByClientId(oldest.clientId),
        };
      });
      expect(result).toEqual({ left: ["3", "4", "5"], dropped: null });
    });
  });

  it("AUTOINCREMENT と UNIQUE のある古いテーブルでも、小さい seq のコメントを残したまま預かれる", async () => {
    const result = await inRoom((sql) => {
      createOldTable(sql);
      for (const seq of [1, 2]) {
        sql.exec(
          "INSERT INTO comments (id, client_id, user_id, user_name, body, direction, superchat_amount, flow_speed, created_at) " +
            "VALUES (?, ?, 'u1', 'たろう', ?, 'rtl', NULL, 'normal', 0)",
          `old-${seq}`,
          `c-old-${seq}`,
          `o${seq}`,
        );
      }
      const queue = new CommentQueue(sql, 3);
      const added = queue.enqueue(user, input("n1"), 1_000_000);
      const found = queue.findByClientId("c-old-2")?.id;
      queue.enqueue(user, input("n2"), 1_000_001);
      const trimmed = queue.list().map((comment) => comment.body);
      queue.ack(added.seq);
      return {
        added: added.seq,
        found,
        trimmed,
        afterAck: queue.list().map((comment) => comment.body),
      };
    });
    expect(result).toEqual({
      added: 1_000_000,
      found: "old-2",
      trimmed: ["o2", "n1", "n2"],
      afterAck: ["n2"],
    });
  });
});
