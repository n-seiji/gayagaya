import { QUIZ_CHOICE_MAX_CHARS, QUIZ_QUESTION_MAX_CHARS, type Locale } from "@gayagaya/shared";
import type { QuizInputMessages } from "./quizInput";
import type { QuizImportMessages } from "./quizImport";

/** 出題の入力が落ちたときに操作窓へ出す文。main (保存の検証) と操作窓 (入力中の検証) の両方が使う。 */
export const quizInputMessages: Readonly<Record<Locale, QuizInputMessages>> = {
  en: {
    invalid: "The quiz isn't valid.",
    "control-chars": "Remove the control characters.",
    "question-empty": "Enter the question.",
    "question-too-long": `Keep the question to ${QUIZ_QUESTION_MAX_CHARS} characters or fewer.`,
    "choices-incomplete": "Enter 2 to 4 choices, with none left blank.",
    "choice-too-long": `Keep each choice to ${QUIZ_CHOICE_MAX_CHARS} characters or fewer.`,
    "correct-missing": "Pick the correct choice.",
    "seconds-out-of-range": "Enter a whole number of 5 to 60 seconds.",
  },
  ja: {
    invalid: "クイズが正しくありません。",
    "control-chars": "制御文字を取り除いてください。",
    "question-empty": "問題文を入れてください。",
    "question-too-long": `問題文は ${QUIZ_QUESTION_MAX_CHARS} 文字以内にしてください。`,
    "choices-incomplete": "選択肢は 2〜4 個にして、空の欄を残さないでください。",
    "choice-too-long": `選択肢は 1 つあたり ${QUIZ_CHOICE_MAX_CHARS} 文字以内にしてください。`,
    "correct-missing": "正解の選択肢を選んでください。",
    "seconds-out-of-range": "秒数は 5〜60 の整数にしてください。",
  },
};

/** まとめて取り込みが落ちたときに操作窓へ出す文。問題ごとの理由は `quizInputMessages` の文を使う。 */
export const quizImportMessages: Readonly<Record<Locale, QuizImportMessages>> = {
  en: {
    unreadable:
      "Couldn't read this as JSON. Paste the AI's output as is, without any text around it.",
    notList: 'The JSON needs a "quizzes" list, like {"quizzes":[…]}.',
    empty: "There are no questions to add.",
    problem: (number, reason) => `Question ${number}: ${reason}`,
  },
  ja: {
    unreadable:
      "JSON として読めませんでした。AI の出力を、前後の文を足さずにそのまま貼ってください。",
    notList: '{"quizzes":[…]} の形で、"quizzes" に問題の配列を入れてください。',
    empty: "追加する問題がありません。",
    problem: (number, reason) => `${number} 問目: ${reason}`,
  },
};
