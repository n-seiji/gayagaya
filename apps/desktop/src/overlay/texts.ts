import { pickLocale, type Locale } from "@gayagaya/shared";

// 発表者の画面 (オーバーレイ) に出す文言。日本語は英語と同じキーを全部持つ (足りないと tsc が落ちる)。
// 参加者が書いたコメントと名前、問題文は訳さない。
const en = {
  feverShout: "FEVER",
  onFireShout: "ON FIRE!",
  superchatTotalShout: (amount: string): string => `${amount} total!`,

  quizTimesUp: "Time's up!",
  quizNotAnswered: (count: number): string => `Not answered yet: ${count}`,
  quizCorrectAnswer: (letter: string): string => `Correct answer: ${letter}`,
  quizNobodyRight: "Nobody got it right.",
  quizNoRanking: "No correct answers yet.",
  quizFinal: "Final results",
  tippersTitle: "Top tippers",
  quizMoreWinners: (count: number): string => `+${count} more`,
  quizCorrectCount: (count: number): string => `${count} correct`,
};

export type OverlayTexts = typeof en;

const ja: OverlayTexts = {
  feverShout: "フィーバー",
  onFireShout: "燃えてる！",
  superchatTotalShout: (amount) => `累計 ${amount} 突破！`,

  quizTimesUp: "時間切れ！",
  quizNotAnswered: (count) => `まだ答えていない ${count} 人`,
  quizCorrectAnswer: (letter) => `正解: ${letter}`,
  quizNobodyRight: "正解者はいませんでした。",
  quizNoRanking: "正解者はまだいません。",
  quizFinal: "最終結果",
  tippersTitle: "金額ランキング",
  quizMoreWinners: (count) => `ほか ${count} 名`,
  quizCorrectCount: (count) => `${count} 問正解`,
};

export const overlayDictionaries: Readonly<Record<Locale, OverlayTexts>> = { en, ja };

/** 端末の言語の並びから、使う辞書を選ぶ。 */
export const overlayTextsFor = (languages: readonly string[]): OverlayTexts =>
  overlayDictionaries[pickLocale(languages)];

export const locale: Locale = pickLocale(navigator.languages);
/** この窓で使う辞書。読み込み時に 1 度だけ決める。テストする関数は、これを読まずに文を引数で受ける。 */
export const t: OverlayTexts = overlayDictionaries[locale];
