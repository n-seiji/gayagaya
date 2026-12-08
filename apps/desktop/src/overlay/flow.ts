import type { Direction } from "@nico-dou/shared";

/** 要素の左上座標。画面の左上を (0, 0) とする。 */
export type FlowPosition = Readonly<{ x: number; y: number }>;

export type FlowRoute = Readonly<{ start: FlowPosition; end: FlowPosition }>;

/** 位置計算の入力。文字の幅と高さは描画した要素を測ったものを使う。 */
export type FlowInput = Readonly<{
  direction: Direction;
  screenWidth: number;
  screenHeight: number;
  textWidth: number;
  textHeight: number;
  lane: number;
}>;

export type LaneAllocation = Readonly<{
  lane: number;
  lastUsedAt: readonly number[];
}>;

const positiveOr = (value: number, fallback: number): number =>
  Number.isFinite(value) && value > 0 ? value : fallback;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

/** lane を 0 以上 count 未満に寄せる。負のレーンも循環させる。 */
const normalizeLane = (lane: number, count: number): number => {
  const raw = Number.isFinite(lane) ? Math.floor(lane) : 0;
  return ((raw % count) + count) % count;
};

/**
 * 向きごとのレーンの総数。
 * 横方向は行、縦方向は列。斜めは入ってくる側の 2 辺に並ぶ開始位置のぶん。
 */
export const laneCountFor = (
  direction: Direction,
  screenWidth: number,
  screenHeight: number,
  textWidth: number,
  textHeight: number,
): number => {
  const width = positiveOr(screenWidth, 1);
  const height = positiveOr(screenHeight, 1);
  const textW = positiveOr(textWidth, 1);
  const textH = positiveOr(textHeight, 1);
  switch (direction) {
    case "rtl":
    case "ltr":
      return Math.max(1, Math.floor(height / textH));
    case "ttb":
    case "btt":
      return Math.max(1, Math.floor(width / textW));
    default:
      return Math.max(1, Math.floor(width / textW)) + Math.max(1, Math.floor(height / textH));
  }
};

/**
 * 最後に使ってから一番時間がたったレーンを選ぶ。
 * まだ使っていないレーンは一番古いものとして扱う。元の配列は変えない。
 */
export const allocateLane = (
  lastUsedAt: readonly number[],
  laneCount: number,
  now: number,
): LaneAllocation => {
  const count = Math.max(1, Number.isFinite(laneCount) ? Math.floor(laneCount) : 1);
  const at = Number.isFinite(now) ? now : 0;
  let lane = 0;
  let oldest = Number.POSITIVE_INFINITY;
  for (let i = 0; i < count; i += 1) {
    const usedAt = lastUsedAt[i];
    const value =
      usedAt === undefined || !Number.isFinite(usedAt) ? Number.NEGATIVE_INFINITY : usedAt;
    if (value < oldest) {
      oldest = value;
      lane = i;
    }
  }
  const next: number[] = [];
  const length = Math.max(lastUsedAt.length, count);
  for (let i = 0; i < length; i += 1) next[i] = lastUsedAt[i] ?? 0;
  next[lane] = at;
  return { lane, lastUsedAt: next };
};

type Diagonal = Readonly<{
  sx: 1 | -1;
  sy: 1 | -1;
  horizontalEdge: "top" | "bottom";
  verticalEdge: "left" | "right";
}>;

const DIAGONALS: Partial<Record<Direction, Diagonal>> = {
  "tl-br": { sx: 1, sy: 1, horizontalEdge: "top", verticalEdge: "left" },
  "tr-bl": { sx: -1, sy: 1, horizontalEdge: "top", verticalEdge: "right" },
  "bl-tr": { sx: 1, sy: -1, horizontalEdge: "bottom", verticalEdge: "left" },
  "br-tl": { sx: -1, sy: -1, horizontalEdge: "bottom", verticalEdge: "right" },
};

/**
 * 向き・画面・文字の大きさ・レーン番号から移動の開始位置と終了位置を計算する。
 * 開始位置と終了位置はどちらも画面の外に置き、直線移動で画面を通るようにする。
 * 座標は要素の左上として扱う。
 */
export const computeFlowRoute = (input: FlowInput): FlowRoute => {
  const screenW = positiveOr(input.screenWidth, 1);
  const screenH = positiveOr(input.screenHeight, 1);
  const textW = positiveOr(input.textWidth, 1);
  const textH = positiveOr(input.textHeight, 1);
  const lane = normalizeLane(
    input.lane,
    laneCountFor(input.direction, screenW, screenH, textW, textH),
  );

  switch (input.direction) {
    case "rtl":
    case "ltr": {
      const y = lane * textH;
      return input.direction === "rtl"
        ? { start: { x: screenW, y }, end: { x: -textW, y } }
        : { start: { x: -textW, y }, end: { x: screenW, y } };
    }
    case "ttb":
    case "btt": {
      const x = lane * textW;
      return input.direction === "ttb"
        ? { start: { x, y: -textH }, end: { x, y: screenH } }
        : { start: { x, y: screenH }, end: { x, y: -textH } };
    }
    default: {
      const diagonal = DIAGONALS[input.direction] as Diagonal;
      const slotsOnHorizontal = Math.max(1, Math.floor(screenW / textW));
      const slotsOnVertical = Math.max(1, Math.floor(screenH / textH));
      const slot = normalizeLane(lane, slotsOnHorizontal + slotsOnVertical);
      let start: FlowPosition;
      if (slot < slotsOnHorizontal) {
        // 上辺または下辺から入る。入ってくる角に近い側から順に並べる。
        const maxX = Math.max(0, screenW - textW);
        const x =
          diagonal.verticalEdge === "left"
            ? clamp(slot * textW, 0, maxX)
            : clamp(maxX - slot * textW, 0, maxX);
        start = { x, y: diagonal.horizontalEdge === "top" ? -textH : screenH };
      } else {
        // 左辺または右辺から入る。入ってくる角に近い側から順に並べる。
        const offset = slot - slotsOnHorizontal;
        const maxY = Math.max(0, screenH - textH);
        const y =
          diagonal.horizontalEdge === "top"
            ? clamp(offset * textH, 0, maxY)
            : clamp(maxY - offset * textH, 0, maxY);
        start = { x: diagonal.verticalEdge === "left" ? -textW : screenW, y };
      }
      // 対角の向きへ、どちらかの軸で画面を完全に出るまで十分に動かす。
      const needX = diagonal.sx > 0 ? screenW - start.x : start.x + textW;
      const needY = diagonal.sy > 0 ? screenH - start.y : start.y + textH;
      const distance = Math.max(needX, needY, 1);
      return {
        start,
        end: { x: start.x + diagonal.sx * distance, y: start.y + diagonal.sy * distance },
      };
    }
  }
};
