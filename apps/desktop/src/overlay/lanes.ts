import type { Direction } from "@gayagaya/shared";

/** 画面を進行方向と直角に固定の刻みで分けたレーン。コメントの大きさに依存しない。 */
export type LaneGrid = Readonly<{ pitch: number; count: number }>;

/** レーンに最後に入ったコメント。衝突の判定に使う。 */
export type LaneOccupant = Readonly<{
  enteredAt: number;
  /** 画面を通り抜ける時間 (ミリ秒)。 */
  durationMs: number;
  /** 進行方向の長さ (px)。横に流れる文字なら幅。 */
  length: number;
  /** 進行方向の移動距離の合計 (px)。画面の長さ + length。 */
  travel: number;
  /** 同じレーンを逆向きに使うコメントを区別する。 */
  heading: 1 | -1;
}>;

/** レーンに入る時刻を除いた、コメントの動き。 */
type LaneMotion = Omit<LaneOccupant, "enteredAt">;

/** 置く前のコメント。入る時刻は pickLane が待ち時間を足して決める。 */
export type LaneRequest = LaneMotion & Readonly<{ span: number }>;

export type LaneState = readonly (LaneOccupant | null)[];

/** 隣り合う前後のコメントの間に空ける距離 (px)。 */
const LANE_GAP_PX = 24;
/** 空きが無いとき、コメントを画面の外で待たせる時間の上限 (ミリ秒)。これ以上待たせると読む前に話題が過ぎる。 */
export const MAX_ENTRY_WAIT_MS = 1500;
// 横は、大きさ「中」の最小のコメント (24px、行の高さ 1.4) の高さに合わせる。大きいコメントは複数の行をまたぐ。
const HORIZONTAL_LANE_PITCH_PX = 34;
const VERTICAL_LANE_PITCH_PX = 48;
/** 道を曲げるときのずれの上限 (px)。縦の列は揺れても画面に収まるよう、左右の端からこの分だけ内側に並べる。 */
export const MAX_WOBBLE_PX = 24;
// 斜めは 45 度で進むので、開始位置を 120px ずらすと隣の道は同じ x で縦に 120px 離れる。文字の箱は横長なので、この縦の距離が箱の高さ以上なら並走しても重ならない。
// 最も高いのは、大きさ「大」(1.25 倍) で弾幕の拡大を受けた 44 × 1.25 × 1.5 ≒ 83px の文字 (行の高さ 1.4 で約 116px) なので 120px で足りる。
const DIAGONAL_SLOT_PITCH_PX = 120;

const finiteOr = (value: number, fallback: number): number =>
  Number.isFinite(value) ? value : fallback;

const positiveOr = (value: number, fallback: number): number =>
  Number.isFinite(value) && value > 0 ? value : fallback;

const isHorizontal = (direction: Direction): boolean => direction === "rtl" || direction === "ltr";
const isVertical = (direction: Direction): boolean => direction === "ttb" || direction === "btt";

export const laneGridFor = (
  direction: Direction,
  screenWidth: number,
  screenHeight: number,
): LaneGrid => {
  const width = positiveOr(screenWidth, 1);
  const height = positiveOr(screenHeight, 1);
  const slots = (length: number, pitch: number): number => Math.max(1, Math.floor(length / pitch));
  if (isHorizontal(direction)) {
    return {
      pitch: HORIZONTAL_LANE_PITCH_PX,
      count: slots(height, HORIZONTAL_LANE_PITCH_PX),
    };
  }
  if (isVertical(direction)) {
    return {
      pitch: VERTICAL_LANE_PITCH_PX,
      count: slots(width - 2 * MAX_WOBBLE_PX, VERTICAL_LANE_PITCH_PX),
    };
  }
  // 入ってくる側の 2 辺に開始位置を並べる。
  return {
    pitch: DIAGONAL_SLOT_PITCH_PX,
    count: slots(width, DIAGONAL_SLOT_PITCH_PX) + slots(height, DIAGONAL_SLOT_PITCH_PX),
  };
};

export type LaneRequestInput = Readonly<{
  screenWidth: number;
  screenHeight: number;
  textWidth: number;
  textHeight: number;
  durationMs: number;
}>;

/** 流すコメントがレーンに求めるもの (またぐ本数、進行方向の長さと距離、向き)。 */
export const laneRequestFor = (direction: Direction, input: LaneRequestInput): LaneRequest => {
  const textW = positiveOr(input.textWidth, 1);
  const textH = positiveOr(input.textHeight, 1);
  const screenW = positiveOr(input.screenWidth, 1);
  const screenH = positiveOr(input.screenHeight, 1);
  const base = { durationMs: input.durationMs };
  if (isHorizontal(direction)) {
    return {
      ...base,
      span: Math.ceil(textH / HORIZONTAL_LANE_PITCH_PX),
      length: textW,
      travel: screenW + textW,
      heading: direction === "rtl" ? 1 : -1,
    };
  }
  if (isVertical(direction)) {
    return {
      ...base,
      span: Math.ceil(textW / VERTICAL_LANE_PITCH_PX),
      length: textH,
      travel: screenH + textH,
      heading: direction === "ttb" ? 1 : -1,
    };
  }
  return {
    ...base,
    span: 1,
    length: textW,
    travel: Math.hypot(screenW, screenH) + textW,
    heading: 1,
  };
};

const speedOf = (occupant: LaneMotion): number =>
  positiveOr(occupant.travel, 1) / positiveOr(occupant.durationMs, 1);

/**
 * 先にいる occupant の後ろへ newcomer を置ける最も早い時刻 (ニコニコ動画と同じ規則)。
 * 同じ向きなら、先の最後尾が画面に入って間が空き、かつ新しい先頭が先の最後尾の退出に追いつかないこと。
 * 逆向きなら、先が画面を出てから。
 */
const freeAt = (occupant: LaneOccupant, newcomer: LaneMotion): number => {
  const enteredAt = finiteOr(occupant.enteredAt, Number.NEGATIVE_INFINITY);
  const leavesAt = enteredAt + positiveOr(occupant.durationMs, 1);
  if (occupant.heading !== newcomer.heading) return leavesAt;
  const tailEnteredAt =
    enteredAt + (positiveOr(occupant.length, 1) + LANE_GAP_PX) / speedOf(occupant);
  const headReachesExitIn =
    (positiveOr(newcomer.travel, 1) - positiveOr(newcomer.length, 0)) / speedOf(newcomer);
  return Math.max(tailEnteredAt, leavesAt - headReachesExitIn);
};

/** span 本のレーンを lane から取るとき、全部が空くまでの時刻。 */
const readyAt = (state: LaneState, lane: number, newcomer: LaneRequest, span: number): number => {
  let latest = Number.NEGATIVE_INFINITY;
  for (let i = lane; i < lane + span; i += 1) {
    const occupant = state[i];
    if (occupant) latest = Math.max(latest, freeAt(occupant, newcomer));
  }
  return latest;
};

const pickIndex = (length: number, random: () => number): number => {
  const roll = finiteOr(random(), 0);
  return Math.min(length - 1, Math.max(0, Math.floor(roll * length)));
};

/**
 * 置くレーンを選ぶ。空いているレーンからランダムに選ぶ (順に埋めると画面の上から流れてしまうため)。
 * 空きが無ければ、いちばん早く空く位置を選び、空くまで (上限 MAX_ENTRY_WAIT_MS) 画面の外で待たせる。
 * 待った分だけ入る時刻を遅らせて覚えるので、次のコメントはその後ろに並ぶ。元の state は変えない。
 */
export const pickLane = (
  state: LaneState,
  grid: LaneGrid,
  newcomer: LaneRequest,
  now: number,
  random: () => number,
): Readonly<{ lane: number; waitMs: number; state: LaneState }> => {
  const count = Math.max(1, Math.floor(finiteOr(grid.count, 1)));
  const span = Math.min(count, Math.max(1, Math.ceil(finiteOr(newcomer.span, 1))));
  const at = finiteOr(now, 0);
  const starts = Array.from({ length: count - span + 1 }, (_, lane) => lane);
  const ready = starts.map((lane) => readyAt(state, lane, newcomer, span));
  const free = starts.filter((lane) => (ready[lane] as number) <= at);
  let candidates = free;
  let waitMs = 0;
  if (free.length === 0) {
    const earliest = Math.min(...ready);
    candidates = starts.filter((lane) => ready[lane] === earliest);
    waitMs = Math.min(earliest - at, MAX_ENTRY_WAIT_MS);
  }
  const lane = candidates[pickIndex(candidates.length, random)] as number;

  const { span: _span, ...request } = newcomer;
  const occupant = { ...request, enteredAt: at + waitMs };
  const next: (LaneOccupant | null)[] = Array.from({ length: count }, (_, i) => state[i] ?? null);
  for (let i = lane; i < lane + span; i += 1) next[i] = occupant;
  return { lane, waitMs, state: next };
};
