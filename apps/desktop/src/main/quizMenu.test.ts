import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it, vi } from "vitest";
import type { PreparedQuiz, RoomSession, RoomState } from "../shared/types";
import { buildQuizMenuTemplate, type QuizMenuInput } from "./quizMenu";
import { mainDictionaries } from "./texts";

const session: RoomSession = {
  roomId: "r",
  joinUrl: "https://x.test/r/r",
  expiresAt: 1,
  access: "nickname",
};
const connected: RoomState = { kind: "connected", room: session };
const quizzes: readonly PreparedQuiz[] = ["q1", "q2", "q3"].map((id, index) => ({
  id,
  question: `${index + 1} 番目の問題の文は、メニューに収まるように途中で切られる長さがある`,
  choices: ["a", "b"],
  correct: "A",
  seconds: 30,
}));

const handlers = {
  advance: vi.fn(),
  showFinalResults: vi.fn(),
  showSuperchatRanking: vi.fn(),
  openControlWindow: vi.fn(),
};
const input = (overrides: Partial<QuizMenuInput> = {}): QuizMenuInput => ({
  texts: mainDictionaries.ja,
  room: connected,
  quiz: { kind: "idle" },
  quizzes,
  askedIds: [],
  hasTippers: true,
  shortcut: { accelerator: "Control+Alt+N", registered: true },
  ...handlers,
  ...overrides,
});
const items = (overrides?: Partial<QuizMenuInput>): MenuItemConstructorOptions[] =>
  buildQuizMenuTemplate(input(overrides));
const [status, advance, , final, tippers, , openWindow] = [0, 1, 2, 3, 4, 5, 6];

describe("buildQuizMenuTemplate", () => {
  it("状態の行、進める、最終結果、金額ランキング、操作窓の順に並ぶ", () => {
    const template = items();
    expect(template.map((item) => item.type ?? "item")).toEqual([
      "item",
      "item",
      "separator",
      "item",
      "item",
      "separator",
      "item",
    ]);
    expect(template[status]?.enabled).toBe(false);
    expect(template[openWindow]?.label).toBe("操作窓を開く");
  });

  it("出題前は、次の問題を出す項目を使え、問題文の先頭を添える", () => {
    const template = items();
    expect(template[status]?.label).toBe("次は 問題 1/3");
    expect(template[advance]?.label).toBe(
      "次の問題を出す: 1 番目の問題の文は、メニューに収まるよ…",
    );
    expect(template[advance]?.enabled).toBe(true);
  });

  it("出題中は、答えの受付中と出し、進める項目は正解を出す", () => {
    const template = items({
      quiz: { kind: "open", closesAt: 1, durationMs: 30_000, answerCount: 0 },
      askedIds: ["q2"],
    });
    expect(template[status]?.label).toBe("問題 2/3 回答受付中");
    expect(template[advance]?.label).toBe("正解を出す");
    expect(template[final]?.enabled).toBe(false);
    expect(template[tippers]?.enabled).toBe(false);
  });

  it("出題の受理を待つあいだは、進める・最終結果・金額ランキングをどれも使えない", () => {
    const template = items({ quiz: { kind: "opening" }, askedIds: ["q1"] });
    expect(template[status]?.label).toBe("出題を始めています");
    expect(template[advance]?.enabled).toBe(false);
    expect(template[final]?.enabled).toBe(false);
    expect(template[tippers]?.enabled).toBe(false);
  });

  it("発表中は、発表中と出し、次の問題を出せる", () => {
    const template = items({ quiz: { kind: "revealed" }, askedIds: ["q1"] });
    expect(template[status]?.label).toBe("問題 1/3 正解発表中");
    expect(template[advance]?.label).toContain("次の問題を出す: 2 番目");
  });

  it("全問を出したら、進める項目は使えない", () => {
    const template = items({ askedIds: ["q1", "q2", "q3"] });
    expect(template[status]?.label).toBe("全問を出しました");
    expect(template[advance]?.enabled).toBe(false);
  });

  it("問題が無い、つながっていない、はそれぞれの理由を出して進められない", () => {
    expect(items({ quizzes: [] })[status]?.label).toBe("問題がありません");
    const none = items({ room: { kind: "no-room" } });
    expect(none[status]?.label).toBe("ルームにつながっていません");
    expect(none[advance]?.enabled).toBe(false);
  });

  it("最終結果と金額ランキングは、操作窓のボタンと同じ条件で使える", () => {
    const template = items({ hasTippers: false });
    expect(template[final]?.enabled).toBe(true);
    expect(template[tippers]?.enabled).toBe(false);
    const closed = items({ room: { kind: "no-room" } });
    expect(closed[final]?.enabled).toBe(false);
  });

  it("ショートカットを登録できたときだけ、進める項目にキーを見せる (押しても二重には動かさない)", () => {
    expect(items()[advance]).toMatchObject({
      accelerator: "Control+Alt+N",
      registerAccelerator: false,
    });
    expect(
      items({ shortcut: { accelerator: "Control+Alt+N", registered: false } })[advance]
        ?.accelerator,
    ).toBeUndefined();
  });

  it("押すと、対応する操作を呼ぶ", () => {
    const template = items();
    for (const index of [advance, final, tippers, openWindow]) {
      const click = template[index]?.click as (() => void) | undefined;
      click?.();
    }
    expect(handlers.advance).toHaveBeenCalledOnce();
    expect(handlers.showFinalResults).toHaveBeenCalledOnce();
    expect(handlers.showSuperchatRanking).toHaveBeenCalledOnce();
    expect(handlers.openControlWindow).toHaveBeenCalledOnce();
  });
});
