/** スパチャの金額の単位。通貨ではなく、このアプリだけの単位 (設計書 4.3)。 */
export const GAYA_UNIT = "ｶﾞﾔ";

/** スパチャの金額と色の定義 (設計書 4.3)。色は金額で決まり、`color` は画面表示用の 16 進値。 */
export const SUPERCHATS = [
  { amount: 100, colorName: "blue", color: "#4a9bff" },
  { amount: 500, colorName: "green", color: "#3ddc84" },
  { amount: 1000, colorName: "yellow", color: "#ffff00" },
  { amount: 5000, colorName: "orange", color: "#ffa500" },
  { amount: 10000, colorName: "red", color: "#ff0000" },
] as const;

export type Superchat = (typeof SUPERCHATS)[number];

export type SuperchatAmount = Superchat["amount"];

/** 選べる金額の一覧 (`SUPERCHATS` から導出する)。 */
export const SUPERCHAT_AMOUNTS: readonly SuperchatAmount[] = SUPERCHATS.map(({ amount }) => amount);

export const isSuperchatAmount = (value: number): value is SuperchatAmount =>
  (SUPERCHAT_AMOUNTS as readonly number[]).includes(value);

/** 金額を画面に出す形にする (桁区切りの数字に単位を続ける。例: `1,000ｶﾞﾔ`)。 */
export const formatGaya = (amount: number): string =>
  `${amount.toLocaleString("en-US")}${GAYA_UNIT}`;
