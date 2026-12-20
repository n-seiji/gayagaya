import { describe, expect, it } from "vitest";
import type { QuizState, RoomSession, RoomState } from "../shared/types";
import { countdownSeconds, quizControls } from "./quizControls";

const room: RoomSession = {
  roomId: "r",
  joinUrl: "https://x.test/r/r",
  expiresAt: 1,
  access: "nickname",
};
const connected: RoomState = { kind: "connected", room };
const idle: QuizState = { kind: "idle" };
const open: QuizState = { kind: "open", closesAt: 20_000, answerCount: 3 };

describe("クイズの操作の出し分け", () => {
  it("ルームがつながっていて、出題中でなければ、出題と最終結果を使える。消すものは無い", () => {
    expect(quizControls(connected, idle)).toEqual({
      canStart: true,
      canClose: false,
      canShowFinal: true,
      canHide: false,
      hint: null,
    });
  });

  it("出題中は、今すぐ閉じるだけを使える", () => {
    expect(quizControls(connected, open)).toMatchObject({
      canStart: false,
      canClose: true,
      canShowFinal: false,
      canHide: false,
    });
  });

  it("発表や順位を出しているあいだは、表示を消せ、次の出題も始められる", () => {
    for (const quiz of [{ kind: "revealed" }, { kind: "ranking" }] as const) {
      expect(quizControls(connected, quiz)).toMatchObject({ canStart: true, canHide: true });
    }
  });

  it("つながっていないあいだは出題できず、理由を見せる。最終結果は出せる", () => {
    const controls = quizControls({ kind: "disconnected", room }, idle);
    expect(controls).toMatchObject({ canStart: false, canShowFinal: true });
    expect(controls.hint).toBe("disconnected");
  });

  it.each([
    ["ルームが無い", { kind: "no-room" } as RoomState],
    ["状態待ち", null],
    ["期限切れ", { kind: "expired", room } as RoomState],
  ])("%s ときは、問題は用意できるが、出題も最終結果も出せず、理由を見せる", (_label, state) => {
    expect(quizControls(state, idle)).toEqual({
      canStart: false,
      canClose: false,
      canShowFinal: false,
      canHide: false,
      hint: "disconnected",
    });
  });
});

describe("残り時間の秒数", () => {
  it("切り上げて数え、締め切りを過ぎたら 0", () => {
    expect(countdownSeconds(20_000, 0)).toBe(20);
    expect(countdownSeconds(20_000, 19_001)).toBe(1);
    expect(countdownSeconds(20_000, 20_000)).toBe(0);
    expect(countdownSeconds(20_000, 25_000)).toBe(0);
  });
});
