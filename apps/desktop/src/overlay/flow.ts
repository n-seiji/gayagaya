import { DIRECTION_SHAPES, shapeOffset, type Direction } from "@gayagaya/shared";
import { MAX_WOBBLE_PX, laneGridFor } from "./lanes";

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
  /** 道を曲げるときの最大のずれ (px)。縦の列はこの分だけ左右の端から離して、揺れても画面に収める。 */
  wobblePx: number;
}>;

/** 文字の高さに対するずれの割合。 */
const WOBBLE_RATIO = 0.6;

/** 文字の高さに応じた、道を曲げるときのずれ (px)。 */
export const wobbleFor = (textHeight: number): number =>
  Math.min(positiveOr(textHeight, 0) * WOBBLE_RATIO, MAX_WOBBLE_PX);

const positiveOr = (value: number, fallback: number): number =>
  Number.isFinite(value) && value > 0 ? value : fallback;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

/** lane を 0 以上 count 未満に寄せる。負のレーンも循環させる。 */
const normalizeLane = (lane: number, count: number): number => {
  const raw = Number.isFinite(lane) ? Math.floor(lane) : 0;
  return ((raw % count) + count) % count;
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
  const grid = laneGridFor(input.direction, screenW, screenH);
  const lane = normalizeLane(input.lane, grid.count);

  switch (input.direction) {
    case "rtl":
    case "ltr": {
      // コメントの下端が画面からはみ出さないように寄せる。
      const y = clamp(lane * grid.pitch, 0, Math.max(0, screenH - textH));
      return input.direction === "rtl"
        ? { start: { x: screenW, y }, end: { x: -textW, y } }
        : { start: { x: -textW, y }, end: { x: screenW, y } };
    }
    case "ttb":
    case "btt": {
      const slack = Math.max(0, screenW - textW);
      const inset = Math.min(positiveOr(input.wobblePx, 0), slack / 2);
      // 列の並びは全体を MAX_WOBBLE_PX だけ内側へずらす。端の列だけ押し込むと隣と重なる。
      const x = clamp(MAX_WOBBLE_PX + lane * grid.pitch, inset, slack - inset);
      return input.direction === "ttb"
        ? { start: { x, y: -textH }, end: { x, y: screenH } }
        : { start: { x, y: screenH }, end: { x, y: -textH } };
    }
    default: {
      const diagonal = DIAGONALS[input.direction] as Diagonal;
      const slotsOnHorizontal = Math.max(1, Math.floor(screenW / grid.pitch));
      let start: FlowPosition;
      if (lane < slotsOnHorizontal) {
        // 上辺または下辺から入る。入ってくる角に近い側から順に並べる。
        const maxX = Math.max(0, screenW - textW);
        const x =
          diagonal.verticalEdge === "left"
            ? clamp(lane * grid.pitch, 0, maxX)
            : clamp(maxX - lane * grid.pitch, 0, maxX);
        start = { x, y: diagonal.horizontalEdge === "top" ? -textH : screenH };
      } else {
        // 左辺または右辺から入る。入ってくる角に近い側から順に並べる。
        const offset = lane - slotsOnHorizontal;
        const maxY = Math.max(0, screenH - textH);
        const y =
          diagonal.horizontalEdge === "top"
            ? clamp(offset * grid.pitch, 0, maxY)
            : clamp(maxY - offset * grid.pitch, 0, maxY);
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

/** アニメーションの 1 フレーム。offset は 0〜1 の進み具合。 */
export type FlowFrame = Readonly<{ offset: number; x: number; y: number }>;

/** 曲がる道を何分割して描くか。折れ線に見えない細かさにする。 */
const WAVE_SEGMENTS = 24;

/**
 * start から end へ進む途中のフレーム。道の形に合わせて、
 * 進行方向と直角に滑らかにずれる (ジグザグ・カーブ)。最初と最後はずれない。
 * ずれは振幅 amplitude (px) で決める。
 */
export const flowFrames = (
  direction: Direction,
  route: FlowRoute,
  amplitude: number,
): readonly FlowFrame[] => {
  const dx = route.end.x - route.start.x;
  const dy = route.end.y - route.start.y;
  const length = Math.hypot(dx, dy) || 1;
  // 進行方向を 90 度回した向き。ずれはこの向きにだけ入れる。
  const perpX = -dy / length;
  const perpY = dx / length;
  const amount = Number.isFinite(amplitude) && amplitude > 0 ? amplitude : 0;
  const style = DIRECTION_SHAPES[direction];
  const offsets =
    style === "straight"
      ? [0, 1]
      : Array.from({ length: WAVE_SEGMENTS + 1 }, (_, i) => i / WAVE_SEGMENTS);
  return offsets.map((offset) => {
    const wave = style === "straight" ? 0 : shapeOffset(style, offset);
    return {
      offset,
      x: route.start.x + dx * offset + perpX * amount * wave,
      y: route.start.y + dy * offset + perpY * amount * wave,
    };
  });
};
