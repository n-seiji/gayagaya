import { SUPERCHAT_TOTAL_MILESTONE_STEP_YEN, type User } from "@nico-dou/shared";

/**
 * 合計金額の追跡状態 (設計書 8.6)。
 * - `totalByUserId`: ユーザーごとのスパチャ合計 (`superchatTotal`)。
 * - `total`: 全員の合計。`totalByUserId` の合計と一致する。
 */
export type MilestoneTrackingState = Readonly<{
  totalByUserId: Readonly<Record<string, number>>;
  total: number;
}>;

/** `applyMilestoneUser` の出力。`milestone` は今回超えた節目。なければ `null`。 */
export type MilestoneTrackingResult = Readonly<{
  state: MilestoneTrackingState;
  milestone: number | null;
}>;

export const createMilestoneTrackingState = (): MilestoneTrackingState => ({
  totalByUserId: {},
  total: 0,
});

const finiteOr = (value: number, fallback: number): number =>
  Number.isFinite(value) ? value : fallback;

/**
 * 合計が節目をまたいだかどうかを求める (設計書 8.6)。
 * 合計が節目を厳密に超えたときをまたいだとみなす。ちょうど節目に着地しただけでは
 * 返さず、次の増加で返す。一度に複数またいだら一番上の節目を返す。入力の状態は変えない。
 */
export const crossedMilestone = (
  previousTotal: number,
  newTotal: number,
  stepYen: number,
): number | null => {
  if (
    !Number.isFinite(previousTotal) ||
    !Number.isFinite(newTotal) ||
    !Number.isFinite(stepYen) ||
    stepYen <= 0
  ) {
    return null;
  }
  if (newTotal <= previousTotal) return null;
  // 新しい合計より小さい一番上の節目。ちょうど節目に着地した場合はその手前になる。
  const candidate = (Math.ceil(newTotal / stepYen) - 1) * stepYen;
  if (candidate < stepYen) return null;
  return previousTotal <= candidate ? candidate : null;
};

/**
 * `snapshot` を合計の基準にする (設計書 8.6)。節目は返さない。
 * 起動時・再接続時に同じお祝いを出さないため、基準だけを置き換える。
 */
export const applyMilestoneSnapshot = (
  _state: MilestoneTrackingState,
  users: readonly User[],
): MilestoneTrackingState => {
  const totalByUserId: Record<string, number> = {};
  for (const user of users) {
    totalByUserId[user.id] = finiteOr(user.superchatTotal, 0);
  }
  const total = Object.values(totalByUserId).reduce<number>((sum, value) => sum + value, 0);
  return { totalByUserId, total };
};

/**
 * `user` イベントを合計へ足し、節目をまたいだらその節目を返す (設計書 8.6)。
 * 入力の状態は変更しない。
 */
export const applyMilestoneUser = (
  state: MilestoneTrackingState,
  user: User,
): MilestoneTrackingResult => {
  const nextUserTotal = finiteOr(user.superchatTotal, 0);
  const totalByUserId = { ...state.totalByUserId, [user.id]: nextUserTotal };
  const total = finiteOr(state.total, 0) - (state.totalByUserId[user.id] ?? 0) + nextUserTotal;
  return {
    state: { totalByUserId, total },
    milestone: crossedMilestone(state.total, total, SUPERCHAT_TOTAL_MILESTONE_STEP_YEN),
  };
};
