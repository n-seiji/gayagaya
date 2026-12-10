/**
 * 最初の 1 通の案内。入力欄に入れておく一言の候補。
 * 日本語の部屋でも英語の部屋でも違和感がなく、色の付く 888888 (拍手、黄) と wwwww / 草 (笑い、緑) を含める。
 */
export const FIRST_POST_LINES: readonly string[] = [
  "888888",
  "wwwww",
  "草",
  "こんにちは",
  "Hello",
  "きた",
  "わくわく",
];

/** 乱数 (0 以上 1 未満を返す関数) を受け取って 1 行選ぶ。テストで固定できるよう、乱数は外から渡す。 */
export const pickFirstLine = (random: () => number): string => {
  const index = Math.min(
    Math.floor(random() * FIRST_POST_LINES.length),
    FIRST_POST_LINES.length - 1,
  );
  return FIRST_POST_LINES[index] ?? "";
};

export type Nudge = Readonly<{
  isActive: () => boolean;
  /** 消す。一度消したら戻さない。 */
  dismiss: () => void;
}>;

/** 「ここを押す」の案内を出している間だけ true の状態。消えたときに 1 度だけ onChange(false) で知らせる。 */
export const createNudge = (onChange: (active: boolean) => void): Nudge => {
  let active = true;
  return {
    isActive: () => active,
    dismiss: () => {
      if (!active) return;
      active = false;
      onChange(false);
    },
  };
};
