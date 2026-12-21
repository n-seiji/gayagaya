import { codePointLength, type SuperchatAmount, type TextSize } from "@gayagaya/shared";

export type CommentSize = Readonly<{ fontSizePx: number }>;

/** 文字数 (コードポイント) の上限ごとの大きさ。短いコメントほど大きく、長いものは小さくして画面を覆いすぎないようにする。 */
const SIZE_TIERS: readonly Readonly<{ maxChars: number; size: CommentSize }>[] = [
  { maxChars: 6, size: { fontSizePx: 44 } },
  { maxChars: 20, size: { fontSizePx: 34 } },
  { maxChars: 50, size: { fontSizePx: 28 } },
];
const LONGEST_COMMENT_SIZE: CommentSize = { fontSizePx: 24 };

/**
 * 投稿者が選んだ大きさ (設計書 4.9) を、文字数で決まる大きさに掛ける倍率。中は今までと同じ。
 * 大の上限は、弾幕で拡大した最も大きい文字の箱が斜めのレーンの間隔に収まることで決まる (`lanes.ts`)。
 */
export const TEXT_SIZE_SCALES: Readonly<Record<TextSize, number>> = {
  small: 0.75,
  medium: 1,
  large: 1.25,
};

export type CommentMoodId = "kusa" | "clap" | "shout" | "plain";

export type CommentMood = Readonly<{ id: CommentMoodId; className: string }>;

type MoodRule = Readonly<{
  mood: CommentMood;
  test: RegExp;
  /** 文字の色を変える mood。スパチャの色を優先するため、スパチャには使わない。 */
  recolors: boolean;
}>;

const PLAIN_MOOD: CommentMood = { id: "plain", className: "comment--plain" };

/** 先に並べたものが優先。NFKC で正規化した本文に当てるので、全角の ｗ ！ ８ も同じ規則で拾える。 */
const MOOD_RULES: readonly MoodRule[] = [
  { mood: { id: "kusa", className: "comment--kusa" }, test: /^[w草]+$/, recolors: true },
  { mood: { id: "clap", className: "comment--clap" }, test: /^8{3,}$/, recolors: true },
  { mood: { id: "shout", className: "comment--shout" }, test: /!{2,}$|!\?|\?!/, recolors: false },
];

export const commentAppearance = (
  body: string,
  superchatAmount: SuperchatAmount | null,
  textSize: TextSize,
): Readonly<{ size: CommentSize; mood: CommentMood }> => {
  const text = body.normalize("NFKC").trim();
  const length = codePointLength(text);
  const tier = SIZE_TIERS.find(({ maxChars }) => length <= maxChars);
  const rule = MOOD_RULES.find(
    ({ test, recolors }) => test.test(text) && !(recolors && superchatAmount !== null),
  );
  const base = tier?.size ?? LONGEST_COMMENT_SIZE;
  return {
    size: { fontSizePx: base.fontSizePx * TEXT_SIZE_SCALES[textSize] },
    mood: rule?.mood ?? PLAIN_MOOD,
  };
};
