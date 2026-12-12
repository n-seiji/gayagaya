/**
 * アイコンの絵 (スクリーンにコメントが流れ、下で観客が盛り上がる) の座標。入口の画面で、角丸の台なしに地へ直に描く。
 * 座標はアプリのアイコン (`docs/assets/icon-dark.svg`) の 220 x 220 と同じ。SVG は参加ページが組む。
 * 色は役割 (`MarkTone`) だけを持ち、実際の色は CSS が決める。
 */
export type MarkTone = "yellow" | "coral" | "mint" | "ink";

/** 画面の中を流れる 1 つの部品。 */
export type MarkPart =
  | Readonly<{
      kind: "bar";
      x: number;
      y: number;
      width: number;
      height: number;
      tone: MarkTone;
    }>
  | Readonly<{ kind: "zigzag"; d: string; strokeWidth: number; tone: MarkTone }>
  | Readonly<{ kind: "heart"; d: string; tone: MarkTone }>;

/** 画面を流れるコメント 1 行。行ごとに少しずらして右から入り、左へ抜ける。 */
export type MarkRow = Readonly<{ parts: readonly MarkPart[] }>;

export type MarkFigure = Readonly<{
  tone: MarkTone;
  head: Readonly<{ cx: number; cy: number; r: number }>;
  body: Readonly<{ cx: number; cy: number; rx: number; ry: number }>;
  /** 腕を上げている (盛り上がっている) 人だけが持つ。 */
  arms?: Readonly<{ d: string; strokeWidth: number }>;
}>;

export type MarkShape = Readonly<{
  viewBox: Readonly<{ x: number; y: number; width: number; height: number }>;
  screen: Readonly<{
    x: number;
    y: number;
    width: number;
    height: number;
    radius: number;
    strokeWidth: number;
  }>;
  rows: readonly MarkRow[];
  /** 左から右の順。 */
  audience: readonly MarkFigure[];
}>;

const round = (value: number): number => Math.round(value * 100) / 100;

const bar = (x: number, y: number, width: number, height: number, tone: MarkTone): MarkPart => ({
  kind: "bar",
  x,
  y,
  width,
  height,
  tone,
});

/** 頭と体の丸に、上げた腕を足した 1 人。 */
const figure = (
  cx: number,
  cy: number,
  r: number,
  tone: MarkTone,
  cheering: boolean,
): MarkFigure => {
  const base = {
    tone,
    head: { cx, cy, r },
    body: { cx, cy: round(cy + r * 2.25), rx: round(r * 1.5), ry: round(r * 1.45) },
  };
  if (!cheering) return base;
  const [elbow, hand] = [round(r * 1.15), round(r * 1.5)];
  const [bottom, top] = [round(cy + r * 1.7), round(cy - r * 1.1)];
  return {
    ...base,
    arms: {
      d: `M${round(cx - elbow)} ${bottom} L${round(cx - hand)} ${top} M${round(cx + elbow)} ${bottom} L${round(cx + hand)} ${top}`,
      strokeWidth: round(r * 0.6),
    },
  };
};

export const MARK: MarkShape = {
  // 左右は腕の先、下は観客の体を切る位置 (アイコンでは台の縁で切れている)。
  viewBox: { x: 8, y: 20, width: 204, height: 194 },
  screen: { x: 24, y: 24, width: 172, height: 112, radius: 18, strokeWidth: 7 },
  rows: [
    { parts: [bar(104, 42, 120, 18, "yellow")] },
    {
      parts: [
        { kind: "zigzag", d: "M42 70l12 20l12 -20l12 20l12 -20", strokeWidth: 9, tone: "ink" },
        bar(104, 72, 54, 16, "ink"),
      ],
    },
    {
      parts: [
        bar(58, 102, 84, 18, "coral"),
        {
          kind: "heart",
          d: "M170 122C156 110 160 96 170 104C180 96 184 110 170 122Z",
          tone: "mint",
        },
      ],
    },
  ],
  audience: [
    figure(38, 182, 16, "ink", false),
    figure(84, 178, 17, "yellow", true),
    figure(134, 182, 16, "mint", false),
    figure(180, 178, 17, "ink", true),
  ],
};
