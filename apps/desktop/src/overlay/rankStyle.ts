export type Crown = "gold" | "silver" | "bronze";

export type RankStyle = Readonly<{ crown: Crown | null; scale: number }>;

const PODIUM: readonly RankStyle[] = [
  { crown: "gold", scale: 1.5 },
  { crown: "silver", scale: 1.25 },
  { crown: "bronze", scale: 1.1 },
];

/** 順位に応じた王冠と文字の倍率。同順位は同じ値を引くので、同じ見た目になる。 */
export const rankStyle = (rank: number): RankStyle => PODIUM[rank - 1] ?? { crown: null, scale: 1 };
