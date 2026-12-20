export const LOCALES = ["en", "ja"] as const;
export type Locale = (typeof LOCALES)[number];

/**
 * 端末の言語の並び (`navigator.languages` など) から画面の言語を決める。
 * 先頭だけを見る: 2 番目以降に日本語があっても、先頭の言語を選んだ人には英語で出す。
 * 対応していない言語は英語にする。
 */
export const pickLocale = (languages: readonly string[]): Locale => {
  const first = languages[0]?.toLowerCase() ?? "";
  return first === "ja" || first.startsWith("ja-") ? "ja" : "en";
};
