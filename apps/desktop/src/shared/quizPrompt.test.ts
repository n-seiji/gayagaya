import {
  QUIZ_CHOICE_MAX_CHARS,
  QUIZ_MAX_CHOICES,
  QUIZ_MIN_CHOICES,
  QUIZ_QUESTION_MAX_CHARS,
  type Locale,
} from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import { parseQuizImport } from "./quizImport";
import { quizInputMessages } from "./quizInputTexts";
import { quizPrompt } from "./quizPrompt";

const locales: readonly Locale[] = ["ja", "en"];

describe("quizPrompt", () => {
  it("日本語の場合、日本語の指示文になる", () => {
    const prompt = quizPrompt("ja");
    expect(prompt).toContain("テーマ:");
    expect(prompt).toContain("問題数:");
    expect(prompt).not.toContain("Theme:");
  });

  it("英語の場合、英語の指示文になる", () => {
    const prompt = quizPrompt("en");
    expect(prompt).toContain("Theme:");
    expect(prompt).toContain("Number of questions:");
    expect(prompt).not.toContain("テーマ");
  });

  it("日本語の指示文は、共有の定数の値を規則に埋め込む", () => {
    const prompt = quizPrompt("ja");
    expect(prompt).toContain(`問題文は ${QUIZ_QUESTION_MAX_CHARS} 文字以内`);
    expect(prompt).toContain(`1 つあたり ${QUIZ_CHOICE_MAX_CHARS} 文字以内`);
    expect(prompt).toContain(`選択肢は ${QUIZ_MIN_CHOICES}〜${QUIZ_MAX_CHOICES} 個`);
  });

  it("英語の指示文は、共有の定数の値を規則に埋め込む", () => {
    const prompt = quizPrompt("en");
    expect(prompt).toContain(`each question to ${QUIZ_QUESTION_MAX_CHARS} characters`);
    expect(prompt).toContain(`each choice to ${QUIZ_CHOICE_MAX_CHARS} characters`);
    expect(prompt).toContain(`Give ${QUIZ_MIN_CHOICES} to ${QUIZ_MAX_CHOICES} choices`);
  });

  it.each(locales)("%s の指示文に載せた JSON の例は、そのまま取り込める", (locale) => {
    const prompt = quizPrompt(locale);
    const example = prompt.slice(prompt.indexOf('{"quizzes"'), prompt.lastIndexOf("]}") + 2);
    const result = parseQuizImport(
      example,
      { unreadable: "u", notList: "n", empty: "e", problem: (n, r) => `${n}: ${r}` },
      quizInputMessages.en,
    );
    expect(result.ok).toBe(true);
  });
});
