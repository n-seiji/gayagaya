import { describe, expect, it } from "vitest";
import { parseQuizInput } from "./quizInput";
import { quizInputMessages } from "./quizInputTexts";

const valid = { question: "  What is 1+1?  ", choices: ["1", "2", "3", "4"], correct: "B" };

describe("出題の検証", () => {
  it("前後の空白を取り除いて通す", () => {
    expect(parseQuizInput(valid, quizInputMessages.en)).toEqual({
      ok: true,
      input: { question: "What is 1+1?", choices: ["1", "2", "3", "4"], correct: "B" },
    });
  });

  it.each([
    ["2 択", { question: "q", choices: ["はい", "いいえ"], correct: "B" }],
    ["3 択", { question: "q", choices: ["1", "2", "3"], correct: "C" }],
  ])("%s も通す", (_label, raw) => {
    expect(parseQuizInput(raw, quizInputMessages.en)).toEqual({ ok: true, input: raw });
  });

  it.each([
    ["問題文が空", { ...valid, question: "   " }, "Enter the question."],
    ["問題文が長すぎる", { ...valid, question: "あ".repeat(101) }, "Keep the question"],
    ["選択肢が 1 つ", { ...valid, choices: ["1"], correct: "A" }, "2 to 4 choices"],
    ["選択肢が 5 つ", { ...valid, choices: ["1", "2", "3", "4", "5"] }, "2 to 4 choices"],
    ["選択肢が空", { ...valid, choices: ["1", "", "3", "4"] }, "2 to 4 choices"],
    [
      "選択肢が長すぎる",
      { ...valid, choices: ["1", "x".repeat(41), "3", "4"] },
      "Keep each choice",
    ],
    ["正解が A〜D でない", { ...valid, correct: "E" }, "Pick the correct choice."],
    [
      "正解が選択肢の数の外 (2 択の C)",
      { ...valid, choices: ["1", "2"], correct: "C" },
      "Pick the correct choice.",
    ],
    ["正解が無い", { question: "q", choices: ["1", "2", "3", "4"] }, "The quiz isn't valid."],
    ["改行を含む", { ...valid, question: "a\nb" }, "control characters"],
    ["オブジェクトでない", "nope", "The quiz isn't valid."],
  ])("%s は落とし、理由を返す", (_label, raw, message) => {
    const result = parseQuizInput(raw, quizInputMessages.en);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toContain(message);
  });

  it("理由の文は、渡した言語の辞書から選ぶ", () => {
    const raw = { ...valid, question: "   " };
    expect(parseQuizInput(raw, quizInputMessages.ja)).toEqual({
      ok: false,
      message: quizInputMessages.ja["question-empty"],
    });
    expect(parseQuizInput("nope", quizInputMessages.ja)).toEqual({
      ok: false,
      message: quizInputMessages.ja.invalid,
    });
  });

  it("絵文字はコードポイントで数える", () => {
    expect(parseQuizInput({ ...valid, question: "🎉".repeat(100) }, quizInputMessages.en).ok).toBe(
      true,
    );
  });
});
