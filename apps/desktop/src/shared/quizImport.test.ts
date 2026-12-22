import { describe, expect, it } from "vitest";
import { parseQuizImport, type QuizImportMessages } from "./quizImport";
import { quizInputMessages } from "./quizInputTexts";

const messages: QuizImportMessages = {
  unreadable: "unreadable",
  notList: "not-list",
  empty: "empty",
  problem: (number, reason) => `Q${number}: ${reason}`,
};
const inputMessages = quizInputMessages.en;

const quiz = (question: string) => ({
  question,
  choices: ["富士山", "北岳", "奥穂高岳"],
  correct: "A",
});
const imported = (question: string) => ({ ...quiz(question), seconds: 30 });
const json = (...questions: readonly unknown[]) => JSON.stringify({ quizzes: questions });
const parse = (text: string) => parseQuizImport(text, messages, inputMessages);

describe("parseQuizImport", () => {
  it("全部の問題が正しい場合、貼った順のまま問題の入力になる", () => {
    expect(parse(json(quiz("一問目"), quiz("二問目")))).toEqual({
      ok: true,
      inputs: [imported("一問目"), imported("二問目")],
    });
  });

  it("取り込んだ問題の制限時間は 30 秒になる", () => {
    const result = parse(json(quiz("一問目")));
    expect(result.ok && result.inputs.map((input) => input.seconds)).toEqual([30]);
  });

  it("問題文の前後の空白は、既存の入力と同じく取り除かれる", () => {
    const result = parse(json(quiz("  一問目  ")));
    expect(result).toEqual({ ok: true, inputs: [imported("一問目")] });
  });

  it("id が付いていても、取り込む値には残らない", () => {
    const result = parse(json({ ...quiz("一問目"), id: "x" }));
    expect(result).toEqual({ ok: true, inputs: [imported("一問目")] });
  });

  it.each([
    ["json 付きのコードフェンス", (body: string) => `\`\`\`json\n${body}\n\`\`\``],
    ["言語なしのコードフェンス", (body: string) => `\`\`\`\n${body}\n\`\`\``],
    [
      "前後に空白と改行があるコードフェンス",
      (body: string) => `\n  \`\`\`JSON\r\n${body}\r\n\`\`\`  \n`,
    ],
  ])("%sで全体が囲まれている場合、外して読む", (_name, wrap) => {
    expect(parse(wrap(json(quiz("一問目"))))).toEqual({ ok: true, inputs: [imported("一問目")] });
  });

  it("コードフェンスの前に文章がある場合、JSON として読めない扱いになる", () => {
    expect(parse(`はい、どうぞ。\n\`\`\`json\n${json(quiz("a"))}\n\`\`\``)).toEqual({
      ok: false,
      message: "unreadable",
    });
  });

  it("途中の問題が不正な場合、何も取り込まず、最初に落ちた問題の番号と理由を返す", () => {
    const tooLong = { ...quiz("三問目"), choices: ["a".repeat(41), "b"] };
    const other = { ...quiz("四問目"), correct: "Z" };
    expect(parse(json(quiz("一"), quiz("二"), tooLong, other))).toEqual({
      ok: false,
      message: `Q3: ${inputMessages["choice-too-long"]}`,
    });
  });

  it("問題がオブジェクトでない場合、その番号で既定の理由を返す", () => {
    expect(parse(json(quiz("一"), "文字列"))).toEqual({
      ok: false,
      message: `Q2: ${inputMessages.invalid}`,
    });
  });

  it("正解が選択肢の数の範囲の外の場合、その問題の番号で落ちる", () => {
    expect(parse(json({ ...quiz("一"), correct: "D" }))).toEqual({
      ok: false,
      message: `Q1: ${inputMessages["correct-missing"]}`,
    });
  });

  it.each([["これは JSON ではない"], [""], ['{"quizzes": [']])(
    "JSON として読めない場合 (%j)、読めない旨を返す",
    (text) => {
      expect(parse(text)).toEqual({ ok: false, message: "unreadable" });
    },
  );

  it.each([
    [{}],
    [{ quizzes: "x" }],
    [{ quizzes: { question: "q" } }],
    [[quiz("配列そのまま")]],
    [null],
    [{ items: [quiz("別のキー")] }],
  ])("quizzes が配列でない場合 (%j)、配列でない旨を返す", (value) => {
    expect(parse(JSON.stringify(value))).toEqual({ ok: false, message: "not-list" });
  });

  it("0 問の場合、空である旨を返す", () => {
    expect(parse(json())).toEqual({ ok: false, message: "empty" });
  });
});
