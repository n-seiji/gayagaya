import type { Comment, ServerEvent, User } from "@nico-dou/shared";
import { describe, expect, it } from "vitest";
import { applyServerEvent, emptyControlState, type ControlState } from "./state";

const userA: User = { id: "a", name: "Aさん", email: "a@example.com", superchatTotal: 500 };
const userB: User = { id: "b", name: "Bさん", email: "b@example.com", superchatTotal: 0 };

const comment = (seq: number, body: string, user: User): Comment => ({
  id: `c-${seq}`,
  body,
  direction: "rtl",
  superchatAmount: null,
  flowSpeed: "normal",
  seq,
  createdAt: seq * 1000,
  user: { id: user.id, name: user.name, email: user.email },
});

describe("applyServerEvent", () => {
  it("snapshot は一覧を置き換え、コメントは新しい順・ユーザーは合計の多い順にする", () => {
    const state: ControlState = {
      comments: [comment(1, "古い", userA)],
      users: [{ ...userB, superchatTotal: 9999 }],
    };
    const next = applyServerEvent(state, {
      type: "snapshot",
      comments: [comment(2, "前の", userB), comment(3, "最新", userA)],
      users: [userB, userA],
    });
    expect(next.comments.map((c) => c.body)).toEqual(["最新", "前の"]);
    expect(next.users.map((u) => u.id)).toEqual(["a", "b"]);
  });

  it("comment は新しい順に追加し、同じ id の再送で重複しない", () => {
    const first = applyServerEvent(emptyControlState, {
      type: "comment",
      comment: comment(1, "1つ目", userA),
    });
    const second = applyServerEvent(first, {
      type: "comment",
      comment: comment(2, "2つ目", userB),
    });
    expect(second.comments.map((c) => c.body)).toEqual(["2つ目", "1つ目"]);

    const duplicated = applyServerEvent(second, {
      type: "comment",
      comment: comment(2, "2つ目（再送）", userB),
    });
    expect(duplicated.comments).toHaveLength(2);
    expect(duplicated.comments[0]?.body).toBe("2つ目（再送）");
  });

  it("delete はそのコメントだけを除き、無い id では一覧が変わらない", () => {
    const state: ControlState = {
      comments: [comment(2, "残る", userA), comment(1, "消える", userB)],
      users: [],
    };
    const next = applyServerEvent(state, { type: "delete", id: "c-1" });
    expect(next.comments.map((c) => c.body)).toEqual(["残る"]);

    const unchanged = applyServerEvent(next, { type: "delete", id: "c-404" });
    expect(unchanged.comments.map((c) => c.body)).toEqual(["残る"]);
  });

  it("user は upsert され、合計が増えると順位が上がる", () => {
    const state: ControlState = { comments: [], users: [userA, userB] };
    const paid: User = { ...userB, superchatTotal: 1000 };
    const next = applyServerEvent(state, { type: "user", user: paid });
    expect(next.users).toHaveLength(2);
    expect(next.users[0]).toEqual(paid);

    const newcomer: User = {
      id: "c",
      name: "Cさん",
      email: "c@example.com",
      superchatTotal: 0,
    };
    const withNewcomer = applyServerEvent(next, { type: "user", user: newcomer });
    expect(withNewcomer.users.map((u) => u.id)).toContain("c");
    expect(withNewcomer.users).toHaveLength(3);
  });

  it("一覧に無い種類のイベントは状態を変えない", () => {
    const state: ControlState = { comments: [comment(1, "そのまま", userA)], users: [userA] };
    const reaction: ServerEvent = { type: "reaction", counts: { clap: 1 } };
    expect(applyServerEvent(state, reaction)).toEqual(state);
  });
});
