import type { Direction } from "@nico-dou/shared";

export type Point = Readonly<{ x: number; y: number }>;
export type Size = Readonly<{ width: number; height: number }>;
export type PathShape = "straight" | "zigzag" | "curve";

/** 向きごとの経路の形。アイコンと同じ分類で、オーバーレイの動きもこれに揃える。 */
export const DIRECTION_SHAPES: Readonly<Record<Direction, PathShape>> = {
  rtl: "straight",
  ltr: "straight",
  "br-tl": "straight",
  ttb: "zigzag",
  "tr-bl": "zigzag",
  btt: "curve",
  "tl-br": "curve",
  "bl-tr": "curve",
};

/** 向きごとの進行方向 (x は右、y は下が正)。 */
export const DIRECTION_VECTORS: Readonly<Record<Direction, Point>> = {
  rtl: { x: -1, y: 0 },
  ltr: { x: 1, y: 0 },
  ttb: { x: 0, y: 1 },
  btt: { x: 0, y: -1 },
  "tl-br": { x: 1, y: 1 },
  "tr-bl": { x: -1, y: 1 },
  "bl-tr": { x: 1, y: -1 },
  "br-tl": { x: -1, y: -1 },
};

/** ジグザグが往復する回数。端で必ず中心線に戻るよう整数にする。 */
const ZIGZAG_PERIODS = 2;

/** 中心線からのずれの比率 (-1〜1)。始点と終点では 0 になる。 */
const lateralOffset = (shape: PathShape, t: number): number => {
  if (shape === "curve") return Math.sin(Math.PI * t);
  if (shape === "zigzag") {
    const phase = (t * ZIGZAG_PERIODS + 0.25) % 1;
    return 1 - Math.abs(4 * phase - 2);
  }
  return 0;
};

/** from から to まで、形に沿った点列を返す (両端を含む)。 */
export const pathPoints = (
  from: Point,
  to: Point,
  shape: PathShape,
  amplitude: number,
  steps: number,
): readonly Point[] => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const normal = { x: -dy / length, y: dx / length };
  return Array.from({ length: steps + 1 }, (_, index) => {
    const t = index / steps;
    const shift = amplitude * lateralOffset(shape, t);
    return { x: from.x + dx * t + normal.x * shift, y: from.y + dy * t + normal.y * shift };
  });
};

const entryCoordinate = (axis: number, box: number, size: number): number => {
  if (axis < 0) return box;
  if (axis > 0) return -size;
  return (box - size) / 2;
};

const exitCoordinate = (axis: number, box: number, size: number): number => {
  if (axis < 0) return -size;
  if (axis > 0) return box;
  return (box - size) / 2;
};

/** 箱の外から入って反対側の外へ抜ける、文字の左上の始点と終点。 */
export const crossingEndpoints = (
  direction: Direction,
  box: Size,
  item: Size,
): Readonly<{ from: Point; to: Point }> => {
  const vector = DIRECTION_VECTORS[direction];
  return {
    from: {
      x: entryCoordinate(vector.x, box.width, item.width),
      y: entryCoordinate(vector.y, box.height, item.height),
    },
    to: {
      x: exitCoordinate(vector.x, box.width, item.width),
      y: exitCoordinate(vector.y, box.height, item.height),
    },
  };
};
