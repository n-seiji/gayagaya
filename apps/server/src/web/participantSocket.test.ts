import { PARTICIPANT_SOCKET_REPLACED_CLOSE_CODE } from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import {
  decideAfterClose,
  parseParticipantEvent,
  participantSocketUrl,
  reconnectDelayMs,
} from "./participantSocket";

const ABNORMAL_CLOSE = 1006;

describe("participantSocketUrl", () => {
  it("https のページなら wss、http なら ws で、同じホストのルームの経路を指す", () => {
    expect(participantSocketUrl("room-1", { protocol: "https:", host: "gaya.example.com" })).toBe(
      "wss://gaya.example.com/api/rooms/room-1/participant/ws",
    );
    expect(participantSocketUrl("room-1", { protocol: "http:", host: "localhost:5180" })).toBe(
      "ws://localhost:5180/api/rooms/room-1/participant/ws",
    );
  });
});

describe("reconnectDelayMs", () => {
  it("倍々に増え、上限で止まる。揺らしても半分より短くならない", () => {
    expect([0, 1, 2, 3].map((n) => reconnectDelayMs(n, 1))).toEqual([1000, 2000, 4000, 8000]);
    expect(reconnectDelayMs(20, 1)).toBe(30_000);
    expect(reconnectDelayMs(20, 0)).toBe(15_000);
    expect(reconnectDelayMs(0, 0)).toBe(500);
  });
});

describe("decideAfterClose", () => {
  const closed = (overrides: Partial<Parameters<typeof decideAfterClose>[0]> = {}) =>
    decideAfterClose({
      code: ABNORMAL_CLOSE,
      failedAttempts: 0,
      openMs: 0,
      random: 1,
      ...overrides,
    });

  it("切れたら、失敗を 1 つ数えて待ってから再接続する", () => {
    expect(closed()).toEqual({ action: "retry", delayMs: 1000, failedAttempts: 1 });
    expect(closed({ failedAttempts: 3 })).toEqual({
      action: "retry",
      delayMs: 8000,
      failedAttempts: 4,
    });
  });

  it.each([
    ["ルームの期限切れ (1001)", 1001],
    ["サーバーが断った (1008)", 1008],
  ])("%s は再接続しない", (_label, code) => {
    expect(closed({ code })).toEqual({ action: "stop" });
  });

  it("別のタブに接続を取られたら、すぐには取り返さず止まる (画面に戻ったときに再開する)", () => {
    expect(closed({ code: PARTICIPANT_SOCKET_REPLACED_CLOSE_CODE })).toEqual({ action: "pause" });
  });

  it("失敗が続いたら止まる。ただし十分長くつながっていたなら、数え直す", () => {
    expect(closed({ failedAttempts: 10 })).toEqual({ action: "pause" });
    expect(closed({ failedAttempts: 10, openMs: 60_000 })).toEqual({
      action: "retry",
      delayMs: 1000,
      failedAttempts: 1,
    });
  });
});

describe("parseParticipantEvent", () => {
  const open = {
    type: "quiz-open",
    quizId: "quiz-0123456789",
    remainingMs: 5000,
    durationMs: 30_000,
    choiceCount: 2,
    answered: null,
  };

  it("形の正しいイベントを通す", () => {
    expect(parseParticipantEvent(JSON.stringify(open))).toEqual(open);
  });

  it("選択肢の数を持たない古いサーバーのイベントは、4 択として読む", () => {
    const { choiceCount: _omitted, ...old } = open;
    expect(parseParticipantEvent(JSON.stringify(old))).toEqual({ ...old, choiceCount: 4 });
  });

  it.each([
    ["JSON でない", "not json"],
    ["知らない種類", JSON.stringify({ type: "snapshot", comments: [] })],
    ["選択肢が A〜D でない", JSON.stringify({ ...open, answered: "E" })],
    ["残り時間が負", JSON.stringify({ ...open, remainingMs: -1 })],
    ["制限時間が無い", JSON.stringify({ ...open, durationMs: undefined })],
    ["制限時間が 0", JSON.stringify({ ...open, durationMs: 0 })],
    ["選択肢の数が 1", JSON.stringify({ ...open, choiceCount: 1 })],
  ])("%s は捨てる", (_label, raw) => {
    expect(parseParticipantEvent(raw)).toBeNull();
  });
});
