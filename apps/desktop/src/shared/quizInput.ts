import {
  QUIZ_CHOICES,
  QUIZ_CHOICE_MAX_CHARS,
  QUIZ_QUESTION_MAX_CHARS,
  codePointLength,
} from "@gayagaya/shared";
import * as v from "valibot";
import type { QuizStartInput } from "./types";

const GENERIC_MESSAGE = "The quiz isn't valid.";
const CONTROL_CHARS = /\p{Cc}/u;

const text = (maxChars: number, emptyMessage: string, tooLongMessage: string) =>
  v.pipe(
    v.string(),
    v.trim(),
    v.check((value) => value.length > 0, emptyMessage),
    v.check((value) => codePointLength(value) <= maxChars, tooLongMessage),
    v.check((value) => !CONTROL_CHARS.test(value), "Remove the control characters."),
  );

const quizStartInputSchema = v.object({
  question: text(
    QUIZ_QUESTION_MAX_CHARS,
    "Enter the question.",
    `Keep the question to ${QUIZ_QUESTION_MAX_CHARS} characters or fewer.`,
  ),
  choices: v.pipe(
    v.array(
      text(
        QUIZ_CHOICE_MAX_CHARS,
        "Fill in all four choices.",
        `Keep each choice to ${QUIZ_CHOICE_MAX_CHARS} characters or fewer.`,
      ),
    ),
    v.length(QUIZ_CHOICES.length, "Fill in all four choices."),
  ),
  correct: v.picklist(QUIZ_CHOICES, "Pick the correct choice."),
});

/** 操作窓から来た出題を検証する。落ちたら、そのまま画面に出せる文を返す。 */
export const parseQuizInput = (
  raw: unknown,
): Readonly<{ ok: true; input: QuizStartInput } | { ok: false; message: string }> => {
  const result = v.safeParse(quizStartInputSchema, raw);
  if (result.success) return { ok: true, input: result.output };
  // 上で決めた文以外 (型の違い、項目の欠け) は valibot の既定の文なので、画面には出さない。
  const message = result.issues[0]?.message ?? "";
  return { ok: false, message: message.startsWith("Invalid") ? GENERIC_MESSAGE : message };
};
