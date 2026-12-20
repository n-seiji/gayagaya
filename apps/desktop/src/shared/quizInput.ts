import {
  QUIZ_CHOICES,
  QUIZ_CHOICE_MAX_CHARS,
  QUIZ_MAX_CHOICES,
  QUIZ_MIN_CHOICES,
  QUIZ_QUESTION_MAX_CHARS,
  codePointLength,
  type QuizChoice,
} from "@gayagaya/shared";
import * as v from "valibot";
import type { QuizStartInput } from "./types";

/**
 * 検証が落ちた理由。画面に出す文は、言語ごとに持つ側 (`quizInputTexts.ts`) が選ぶので、スキーマの文は理由の印にする。
 * `invalid` は、型の違いや項目の欠けなど、上のどれでもない落ち方 (valibot の既定の文は画面に出さない)。
 */
export const QUIZ_INPUT_PROBLEMS = [
  "control-chars",
  "question-empty",
  "question-too-long",
  "choices-incomplete",
  "choice-too-long",
  "correct-missing",
] as const;
export type QuizInputProblem = (typeof QUIZ_INPUT_PROBLEMS)[number];
export type QuizInputMessages = Readonly<Record<QuizInputProblem | "invalid", string>>;

const CONTROL_CHARS = /\p{Cc}/u;

const text = (maxChars: number, emptyProblem: QuizInputProblem, tooLongProblem: QuizInputProblem) =>
  v.pipe(
    v.string(),
    v.trim(),
    v.check((value) => value.length > 0, emptyProblem),
    v.check((value) => codePointLength(value) <= maxChars, tooLongProblem),
    v.check((value) => !CONTROL_CHARS.test(value), "control-chars"),
  );

/** 問題 1 つの項目。`quizFieldsSchema` が規則を足す。保存した一覧の 1 件 (ID つき) も、同じ項目と規則で読む。 */
export const quizFieldEntries = {
  question: text(QUIZ_QUESTION_MAX_CHARS, "question-empty", "question-too-long"),
  // 選択肢の数 (2〜4) が、そのまま出題の選択肢の数になる。
  choices: v.pipe(
    v.array(text(QUIZ_CHOICE_MAX_CHARS, "choices-incomplete", "choice-too-long")),
    v.minLength(QUIZ_MIN_CHOICES, "choices-incomplete"),
    v.maxLength(QUIZ_MAX_CHOICES, "choices-incomplete"),
  ),
  correct: v.picklist(QUIZ_CHOICES, "correct-missing"),
};

/** 正解が、選択肢の数の範囲の文字か (2 択なら A か B)。選択肢の側が落ちているときは、この検証は動かず、そちらの理由が返る。 */
export const isCorrectWithinChoices = ({
  choices,
  correct,
}: Readonly<{ choices: readonly unknown[]; correct: QuizChoice }>): boolean =>
  QUIZ_CHOICES.indexOf(correct) < choices.length;

/** 問題 1 つの項目の規則。操作窓からの入力と、保存した一覧の読み込みで同じものを使う。 */
export const quizFieldsSchema = v.pipe(
  v.object(quizFieldEntries),
  v.check((fields) => isCorrectWithinChoices(fields), "correct-missing"),
);

/** 操作窓から来た出題を検証する。落ちたら、そのまま画面に出せる文を返す。 */
export const parseQuizInput = (
  raw: unknown,
  messages: QuizInputMessages,
): Readonly<{ ok: true; input: QuizStartInput } | { ok: false; message: string }> => {
  const result = v.safeParse(quizFieldsSchema, raw);
  if (result.success) return { ok: true, input: result.output };
  const problem = QUIZ_INPUT_PROBLEMS.find((code) => code === result.issues[0]?.message);
  return { ok: false, message: messages[problem ?? "invalid"] };
};
