import type { Direction } from "./directions";

export const PATH_SHAPES = ["straight", "curve", "zigzag"] as const;

/** コメントの道の形。向きの矢印の形と対応させる。 */
export type PathShape = (typeof PATH_SHAPES)[number];

/** 向きごとの道の形。投稿ページの飛んでいく文字とオーバーレイの動きが同じ表を見る。 */
export const DIRECTION_SHAPES: Readonly<Record<Direction, PathShape>> = {
  rtl: "straight",
  ltr: "straight",
  ttb: "zigzag",
  btt: "curve",
  "tl-br": "curve",
  "tr-bl": "zigzag",
  "bl-tr": "curve",
  "br-tl": "straight",
};

/** ジグザグの波の数。端で必ず中心線に戻るよう整数にする。 */
const ZIGZAG_PERIODS = 2;

/** 進み具合 t (0〜1) に対する、進行方向と直角のずれ (-1〜1)。両端は 0。 */
export const shapeOffset = (shape: PathShape, t: number): number => {
  if (shape === "curve") return Math.sin(Math.PI * t);
  if (shape === "zigzag") return Math.sin(2 * Math.PI * ZIGZAG_PERIODS * t);
  return 0;
};
