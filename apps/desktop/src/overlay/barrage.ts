import {
  BARRAGE_MAX_ECHOES,
  BARRAGE_WALL_COOLDOWN_MS,
  BARRAGE_WALL_TRIGGER_COUNT,
  BARRAGE_WINDOW_MS,
} from "@gayagaya/shared";

/**
 * 弾幕の判定状態 (設計書 8.7)。
 * - `seenAtByKey`: 文面 (key) ごとの、窓の中の出現時刻。古い順。
 * - `lastWallAtByKey`: 文面ごとの最後の弾幕の時刻。クールダウンの間だけ持つ。
 */
export type BarrageState = Readonly<{
  seenAtByKey: ReadonlyMap<string, readonly number[]>;
  lastWallAtByKey: ReadonlyMap<string, number>;
}>;

export type BarrageResult = Readonly<{
  state: BarrageState;
  /** 窓の中で同じ文面が何件目か (今回を含む)。 */
  level: number;
  /** 今回のコメントに付ける残像の数。弾幕のときは壁が代わりになるので 0。 */
  echoes: number;
  /** 画面を同じ文面で埋めるかどうか。 */
  wall: boolean;
}>;

export const createBarrageState = (): BarrageState => ({
  seenAtByKey: new Map(),
  lastWallAtByKey: new Map(),
});

/** 末尾に付けて語尾を伸ばす記号。「すごい！！」と「すごい」を同じ文面にする。 */
const TRAILING_MARKS = /[!?.,~、。〜～ー…]+$/u;
/** 同じ文字の 4 つ以上の連続。「うおおおお」と「うおおおおおお」を同じ文面にする。 */
const LONG_RUN = /(.)\1{3,}/gsu;

/** 同じ文面と見なすための key。空なら、どの文面とも一致させない。 */
export const barrageKey = (body: string): string =>
  body
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/gu, "")
    .replace(TRAILING_MARKS, "")
    .replace(LONG_RUN, "$1$1$1");

const finiteOr = (value: number, fallback: number): number =>
  Number.isFinite(value) ? value : fallback;

/**
 * 1 件のコメントの key と現在時刻から、水準・残像・弾幕と更新後の状態を求める。
 * 中で `Date.now()` は呼ばない。窓の下限とクールダウンの明けはちょうどの時刻を含む。
 * 窓の外の key とクールダウンが明けた記録は捨てるので、種類が多くても状態は増え続けない。
 * 入力の状態は変更しない。
 */
export const advanceBarrage = (state: BarrageState, key: string, now: number): BarrageResult => {
  const at = finiteOr(now, 0);
  const windowStart = at - BARRAGE_WINDOW_MS;

  // 文面はユーザーの入力なので、"constructor" などが Object.prototype に当たらないよう Map で持つ。
  const seenAtByKey = new Map<string, readonly number[]>();
  for (const [seenKey, seenAt] of state.seenAtByKey) {
    const withinWindow = seenAt.filter((time) => Number.isFinite(time) && time >= windowStart);
    if (withinWindow.length > 0) seenAtByKey.set(seenKey, withinWindow);
  }
  const lastWallAtByKey = new Map<string, number>();
  for (const [wallKey, wallAt] of state.lastWallAtByKey) {
    if (Number.isFinite(wallAt) && at - wallAt < BARRAGE_WALL_COOLDOWN_MS) {
      lastWallAtByKey.set(wallKey, wallAt);
    }
  }

  if (key === "") {
    return { state: { seenAtByKey, lastWallAtByKey }, level: 1, echoes: 0, wall: false };
  }

  const seen = [...(seenAtByKey.get(key) ?? []), at];
  seenAtByKey.set(key, seen);
  const level = seen.length;
  const wall = level >= BARRAGE_WALL_TRIGGER_COUNT && !lastWallAtByKey.has(key);
  if (wall) lastWallAtByKey.set(key, at);
  const echoes = wall || level === 1 ? 0 : Math.min(level - 1, BARRAGE_MAX_ECHOES);
  return { state: { seenAtByKey, lastWallAtByKey }, level, echoes, wall };
};
