import { describe, expect, it } from "vitest";
import type { RoomSession, RoomState } from "../shared/types";
import { canCreateRoom } from "../shared/canCreateRoom";
import { initialRoomState, reduceRoom, type RoomEvent } from "./roomState";

const room: RoomSession = {
  roomId: "room-1",
  joinUrl: "https://x.test/r/room-1",
  access: "nickname",
  expiresAt: 10_000,
};
const NOW = 1_000;
const noRoom: RoomState = { kind: "no-room" };

const run = (start: RoomState, ...events: readonly RoomEvent[]): RoomState =>
  events.reduce(reduceRoom, start);

describe("ルームの状態機械", () => {
  it("最初は保存されたルームを読み込み中で、ルームは作れない。保存されたルームが無いと分かったらルーム無しになる", () => {
    expect(initialRoomState).toEqual({ kind: "loading" });
    expect(run(initialRoomState, { type: "create-requested" })).toEqual(initialRoomState);
    expect(canCreateRoom(initialRoomState)).toBe(false);
    expect(run(initialRoomState, { type: "no-saved-room" })).toEqual(noRoom);
    expect(run(noRoom, { type: "no-saved-room" })).toEqual(noRoom);
  });

  it("ルームを手放している間は、作成も 2 回目の終了もできない。終えたらルーム無しになる", () => {
    const ending = run(
      initialRoomState,
      { type: "restore", room, now: NOW },
      { type: "end-requested" },
    );
    expect(ending).toEqual({ kind: "ending", room });
    expect(canCreateRoom(ending)).toBe(false);
    for (const event of [
      { type: "create-requested" },
      { type: "end-requested" },
      { type: "gone" },
      { type: "socket-open" },
      { type: "tick", now: 99_999 },
    ] as const) {
      expect(run(ending, event)).toEqual(ending);
    }
    expect(run(ending, { type: "end" })).toEqual(noRoom);
    expect(run(ending, { type: "storage-failed", message: "消せません" })).toEqual({
      kind: "error",
      reason: "storage",
      message: "消せません",
      room,
    });
  });

  it("手放すルームが無い状態では、終了を求められても変わらない", () => {
    for (const state of [initialRoomState, noRoom, { kind: "creating" } as const]) {
      expect(run(state, { type: "end-requested" })).toEqual(state);
    }
  });

  it("接続先が不正なら、ルームを作らせずエラーにする", () => {
    const state = run(initialRoomState, { type: "config-invalid", message: "接続先が未設定" });
    expect(state).toEqual({
      kind: "error",
      reason: "config",
      message: "接続先が未設定",
      room: null,
    });
    expect(run(state, { type: "create-requested" })).toEqual(state);
  });

  it("作成 → 接続中 → 接続済み → 切断 → 再接続", () => {
    const state = run(noRoom, { type: "create-requested" }, { type: "created", room });
    expect(state).toEqual({ kind: "connecting", room });
    expect(run(state, { type: "socket-open" }).kind).toBe("connected");
    expect(run(state, { type: "socket-open" }, { type: "socket-closed" }).kind).toBe(
      "disconnected",
    );
    expect(
      run(state, { type: "socket-open" }, { type: "socket-closed" }, { type: "socket-connecting" }),
    ).toEqual({ kind: "connecting", room });
  });

  it("作成に失敗したらメッセージつきのエラーになり、作り直せる", () => {
    const failed = run(
      noRoom,
      { type: "create-requested" },
      { type: "create-failed", message: "失敗" },
    );
    expect(failed).toEqual({ kind: "error", reason: "create", message: "失敗", room: null });
    expect(run(failed, { type: "create-requested" })).toEqual({ kind: "creating" });
  });

  it("作成中や接続中に、もう一度作成を求めても状態は変わらない (ルームは 1 つだけ)", () => {
    const connected = run(noRoom, { type: "create-requested" }, { type: "created", room });
    expect(run(connected, { type: "create-requested" })).toEqual(connected);
    const creating = run(noRoom, { type: "create-requested" });
    expect(run(creating, { type: "create-requested" })).toEqual(creating);
  });

  it("保存済みのルームは、期限内なら再接続し、期限が過ぎていれば expired にする", () => {
    expect(run(initialRoomState, { type: "restore", room, now: NOW })).toEqual({
      kind: "connecting",
      room,
    });
    expect(run(initialRoomState, { type: "restore", room, now: room.expiresAt })).toEqual({
      kind: "expired",
      room,
    });
  });

  it("期限を過ぎたら expired になり、新しいルームを作れる", () => {
    const connected = run(
      initialRoomState,
      { type: "restore", room, now: NOW },
      { type: "socket-open" },
    );
    expect(run(connected, { type: "tick", now: room.expiresAt - 1 })).toEqual(connected);
    const expired = run(connected, { type: "tick", now: room.expiresAt });
    expect(expired).toEqual({ kind: "expired", room });
    expect(run(expired, { type: "create-requested" })).toEqual({ kind: "creating" });
  });

  it("サーバーが 404 や 1001 で期限切れを伝えたら expired にして、以後の切断では戻さない", () => {
    const connected = run(
      initialRoomState,
      { type: "restore", room, now: NOW },
      { type: "socket-open" },
    );
    const expired = run(connected, { type: "gone" });
    expect(expired).toEqual({ kind: "expired", room });
    expect(run(expired, { type: "socket-closed" })).toEqual(expired);
    expect(run(expired, { type: "socket-open" })).toEqual(expired);
  });

  it("鍵が合わないときは、ルームを持ったままエラーにする", () => {
    const state = run(
      initialRoomState,
      { type: "restore", room, now: NOW },
      { type: "unauthorized", message: "This room's host key doesn't match." },
    );
    expect(state).toEqual({
      kind: "error",
      reason: "unauthorized",
      message: "This room's host key doesn't match.",
      room,
    });
    expect(run(state, { type: "socket-closed" })).toEqual(state);
  });

  it("保存に失敗したら、ルームがあればそれを持ったままエラーにし、無ければ作り直せるエラーにする", () => {
    const state = run(
      initialRoomState,
      { type: "restore", room, now: NOW },
      { type: "storage-failed", message: "保存できません" },
    );
    expect(state).toEqual({ kind: "error", reason: "storage", message: "保存できません", room });

    const withoutRoom = run(initialRoomState, { type: "storage-failed", message: "読めません" });
    expect(withoutRoom).toEqual({
      kind: "error",
      reason: "storage",
      message: "読めません",
      room: null,
    });
    expect(run(withoutRoom, { type: "create-requested" })).toEqual({ kind: "creating" });
  });

  it("ルームを持ったままの保存エラーからは新しいルームを作れない (古い鍵が消えてしまうため)", () => {
    const state = run(
      initialRoomState,
      { type: "restore", room, now: NOW },
      { type: "storage-failed", message: "保存できません" },
    );
    expect(run(state, { type: "create-requested" })).toEqual(state);
    expect(canCreateRoom(state)).toBe(false);
  });

  it("鍵が合わないエラーからは、新しいルームを作れる (その鍵はもう使えないため)", () => {
    const state = run(
      initialRoomState,
      { type: "restore", room, now: NOW },
      { type: "unauthorized", message: "This room's host key doesn't match." },
    );
    expect(run(state, { type: "create-requested" })).toEqual({ kind: "creating" });
    expect(canCreateRoom(state)).toBe(true);
  });

  it("ルームを終了すると、どの状態からでもルーム無しに戻る", () => {
    for (const start of [
      run(initialRoomState, { type: "restore", room, now: NOW }),
      run(initialRoomState, { type: "restore", room, now: NOW }, { type: "gone" }),
      run(
        initialRoomState,
        { type: "restore", room, now: NOW },
        { type: "unauthorized", message: "This room's host key doesn't match." },
      ),
    ]) {
      expect(run(start, { type: "end" })).toEqual({ kind: "no-room" });
    }
  });

  it("ルームが無い状態では、接続やタイマーのイベントを無視する", () => {
    for (const event of [
      { type: "socket-open" },
      { type: "socket-closed" },
      { type: "tick", now: 99_999 },
      { type: "gone" },
    ] as const) {
      expect(run(initialRoomState, event)).toEqual(initialRoomState);
    }
  });
});
