import { SUPERCHAT_TOTAL_MILESTONE_STEP_GAYA, type Comment } from "@gayagaya/shared";

/** 合計金額の追跡状態 (設計書 8.6)。`total` は部屋の全員のスパチャ合計。 */
export type MilestoneTrackingState = Readonly<{ total: number }>;

/** `applyMilestoneComment` の出力。`milestone` は今回超えた節目。なければ `null`。 */
export type MilestoneTrackingResult = Readonly<{
  state: MilestoneTrackingState;
  milestone: number | null;
}>;

const amountOf = (comment: Comment): number => comment.superchatAmount ?? 0;

/**
 * 合計が節目をまたいだかどうかを求める (設計書 8.6)。
 * 合計が節目を厳密に超えたときをまたいだとみなす。ちょうど節目に着地しただけでは
 * 返さず、次の増加で返す。一度に複数またいだら一番上の節目を返す。入力の状態は変えない。
 */
export const crossedMilestone = (
  previousTotal: number,
  newTotal: number,
  stepGaya: number,
): number | null => {
  if (
    !Number.isFinite(previousTotal) ||
    !Number.isFinite(newTotal) ||
    !Number.isFinite(stepGaya) ||
    stepGaya <= 0
  ) {
    return null;
  }
  if (newTotal <= previousTotal) return null;
  // 新しい合計より小さい一番上の節目。ちょうど節目に着地した場合はその手前になる。
  const candidate = (Math.ceil(newTotal / stepGaya) - 1) * stepGaya;
  if (candidate < stepGaya) return null;
  return previousTotal <= candidate ? candidate : null;
};

/**
 * 読み込んだ履歴の合計を基準にする。節目は返さない。
 * 起動時や再接続後に、すでに越えた節目を祝い直さないための基準。
 */
export const baselineMilestoneState = (history: readonly Comment[]): MilestoneTrackingState => ({
  total: history.reduce((sum, comment) => sum + amountOf(comment), 0),
});

/** 今届いたコメントを合計へ足し、節目をまたいだらその節目を返す。入力の状態は変更しない。 */
export const applyMilestoneComment = (
  state: MilestoneTrackingState,
  comment: Comment,
): MilestoneTrackingResult => {
  const total = state.total + amountOf(comment);
  return {
    state: { total },
    milestone: crossedMilestone(state.total, total, SUPERCHAT_TOTAL_MILESTONE_STEP_GAYA),
  };
};
