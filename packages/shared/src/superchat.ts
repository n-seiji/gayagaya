/** スパチャの金額と色の定義 (設計書 4.3)。色は金額で決まり、`color` は画面表示用の 16 進値。 */
export const SUPERCHATS = [
  { amount: 100, colorName: "青", color: "#0000ff" },
  { amount: 500, colorName: "緑", color: "#008000" },
  { amount: 1000, colorName: "黄", color: "#ffff00" },
  { amount: 5000, colorName: "橙", color: "#ffa500" },
  { amount: 10000, colorName: "赤", color: "#ff0000" },
] as const;

export type Superchat = (typeof SUPERCHATS)[number];

export type SuperchatAmount = Superchat["amount"];

/** 選べる金額の一覧 (`SUPERCHATS` から導出する)。 */
export const SUPERCHAT_AMOUNTS: readonly SuperchatAmount[] = SUPERCHATS.map(({ amount }) => amount);

export const isSuperchatAmount = (value: number): value is SuperchatAmount =>
  (SUPERCHAT_AMOUNTS as readonly number[]).includes(value);
