import { env, runInDurableObject } from "cloudflare:test";
import type { CreateCommentInput, SealedBody } from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import { CommentQueue } from "./commentQueue";

/** キューは封の中身を見ず、そのまま預かるだけ。短い目印を封の代わりに使う。 */
const input = (body: string): CreateCommentInput => ({
  body: body as SealedBody,
  direction: "rtl",
  flowSpeed: "normal",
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
});
