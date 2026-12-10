/**
 * 署名の図形。アイコンと同じ「文字が点にほどけて横へ流れる」2 本の列 (a は右へ、b は左へ流れる)。
 * 操作窓と参加ページは別のバンドルなので、座標だけをここに置き、SVG は各自が組み立てる。
 */
export type TrailRow = Readonly<{
  role: "a" | "b";
  /** ジグザグの線。 */
  stroke: string;
  /** ほどけた点。流れる向きへ小さく薄くなる。 */
  dots: readonly Readonly<{ cx: number; cy: number; r: number }>[];
}>;

export type TrailShape = Readonly<{
  width: number;
  height: number;
  strokeWidth: number;
  rows: readonly TrailRow[];
}>;

/** ワードマークの横に置く小さい形。 */
export const TRAIL_MARK: TrailShape = {
  width: 56,
  height: 28,
  strokeWidth: 3,
  rows: [
    {
      role: "a",
      stroke: "M2 4L7 11L12 4L17 11L22 4",
      dots: [
        { cx: 29, cy: 8, r: 2.2 },
        { cx: 35, cy: 5.5, r: 1.7 },
        { cx: 40.5, cy: 7.5, r: 1.2 },
      ],
    },
    {
      role: "b",
      stroke: "M40 17L35 24L30 17L25 24L20 17",
      dots: [
        { cx: 13, cy: 21, r: 2.2 },
        { cx: 7, cy: 18.5, r: 1.7 },
        { cx: 2.5, cy: 20.5, r: 1.2 },
      ],
    },
  ],
};

/** 入口の画面の上半分に広げる大きい形。 */
export const TRAIL_WIDE: TrailShape = {
  width: 440,
  height: 120,
  strokeWidth: 12,
  rows: [
    {
      role: "a",
      stroke: "M8 12L32 46L56 12L80 46L104 12L128 46L152 12",
      dots: [
        { cx: 184, cy: 32, r: 8 },
        { cx: 212, cy: 22, r: 7 },
        { cx: 236, cy: 31, r: 5.5 },
        { cx: 256, cy: 26, r: 4.5 },
        { cx: 274, cy: 30, r: 3.5 },
        { cx: 290, cy: 27, r: 2.5 },
        { cx: 304, cy: 29, r: 1.8 },
      ],
    },
    {
      role: "b",
      stroke: "M432 74L408 108L384 74L360 108L336 74L312 108L288 74",
      dots: [
        { cx: 256, cy: 92, r: 8 },
        { cx: 228, cy: 82, r: 7 },
        { cx: 204, cy: 91, r: 5.5 },
        { cx: 184, cy: 86, r: 4.5 },
        { cx: 166, cy: 90, r: 3.5 },
        { cx: 150, cy: 87, r: 2.5 },
        { cx: 136, cy: 89, r: 1.8 },
      ],
    },
  ],
};
