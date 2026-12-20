import { QUIZ_MIN_CHOICES } from "@gayagaya/shared";

/** 編集中の選択肢。`correct` は正解の位置 (0 始まり)。まだ決めていなければ null。 */
export type ChoiceDraft = Readonly<{ choices: readonly string[]; correct: number | null }>;

/**
 * `at` 番目の選択肢を消し、後ろを詰める。消したのが正解なら正解を外し、前を消したなら同じ選択肢を指し続ける。
 * 最小の数を下回るときは何もしない。
 */
export const removeChoice = (draft: ChoiceDraft, at: number): ChoiceDraft => {
  if (draft.choices.length <= QUIZ_MIN_CHOICES) return draft;
  const { correct } = draft;
  return {
    choices: draft.choices.filter((_, index) => index !== at),
    correct: correct === null || correct === at ? null : correct > at ? correct - 1 : correct,
  };
};
