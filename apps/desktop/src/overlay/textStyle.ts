import { codePointLength, type SuperchatAmount } from "@gayagaya/shared";

export type CommentSize = Readonly<{ fontSizePx: number }>;

/** 文字数 (コードポイント) の上限ごとの大きさ。短いコメントほど大きく、長いものは小さくして画面を覆いすぎないようにする。 */
const SIZE_TIERS: readonly Readonly<{ maxChars: number; size: CommentSize }>[] = [
  { maxChars: 6, size: { fontSizePx: 44 } },
  { maxChars: 20, size: { fontSizePx: 34 } },
  { maxChars: 50, size: { fontSizePx: 28 } },
];
const LONGEST_COMMENT_SIZE: CommentSize = { fontSizePx: 24 };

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
): Readonly<{ size: CommentSize; mood: CommentMood }> => {
  const text = body.normalize("NFKC").trim();
  const length = codePointLength(text);
  const tier = SIZE_TIERS.find(({ maxChars }) => length <= maxChars);
  const rule = MOOD_RULES.find(
    ({ test, recolors }) => test.test(text) && !(recolors && superchatAmount !== null),
  );
  return { size: tier?.size ?? LONGEST_COMMENT_SIZE, mood: rule?.mood ?? PLAIN_MOOD };
};
