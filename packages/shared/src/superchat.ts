/** スパチャの金額の単位。通貨ではなく、このアプリだけの単位 (設計書 4.3)。数字の前に置く。 */
export const AMOUNT_UNIT = "💰";

/**
 * スパチャの金額と色の定義 (設計書 4.3)。色は金額で決まる。
 * `color` は発表者の画面 (オーバーレイ) に流れる色で、そのまま使う。
 * `uiColor` は操作窓と参加ページの画面部品 (点・枠・金額) 用に、暗い面になじむよう彩度を落とした同じ色相の値。
 */
export const SUPERCHATS = [
  { amount: 100, colorName: "blue", color: "#4a9bff", uiColor: "#62a4f2" },
  { amount: 500, colorName: "green", color: "#3ddc84", uiColor: "#6fcf7f" },
  { amount: 1000, colorName: "yellow", color: "#ffff00", uiColor: "#e6e36a" },
  { amount: 5000, colorName: "orange", color: "#ffa500", uiColor: "#f5883a" },
  { amount: 10000, colorName: "red", color: "#ff0000", uiColor: "#f0605a" },
] as const;

export type Superchat = (typeof SUPERCHATS)[number];

export type SuperchatAmount = Superchat["amount"];

/** 選べる金額の一覧 (`SUPERCHATS` から導出する)。 */
export const SUPERCHAT_AMOUNTS: readonly SuperchatAmount[] = SUPERCHATS.map(({ amount }) => amount);

export const isSuperchatAmount = (value: number): value is SuperchatAmount =>
  (SUPERCHAT_AMOUNTS as readonly number[]).includes(value);

/** 金額を画面に出す形にする (単位に桁区切りの数字を続ける。例: `💰1,000`)。 */
export const formatAmount = (amount: number): string =>
  `${AMOUNT_UNIT}${amount.toLocaleString("en-US")}`;
