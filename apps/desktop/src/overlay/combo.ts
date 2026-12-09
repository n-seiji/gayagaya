import {
  COMBO_COOLDOWN_MS,
  COMBO_GAUGE_MIN_COUNT,
  COMBO_TRIGGER_COUNT,
  COMBO_WINDOW_MS,
  JUMBO_COOLDOWN_MS,
  JUMBO_TRIGGER_KIND_COUNT,
  JUMBO_WINDOW_MS,
  REACTION_IDS,
  type ReactionId,
} from "@gayagaya/shared";

/** `advanceCombo` へ追加する 1 回ぶんのリアクション。`at` は出す時刻 (ミリ秒)。 */
export type ComboAddition = Readonly<{ reaction: ReactionId; at: number }>;

/** 演出が成立した 1 件。全部盛りの判定に使う履歴として持つ。 */
export type ComboEffectRecord = Readonly<{ reaction: ReactionId; at: number }>;

/**
 * コンボ判定の状態。
 * - `receivedAtByReaction`: 種類ごとの受信時刻 (出す時刻) の列。古い順で、窓の外は整理する。
 * - `lastEffectAtByReaction`: 種類ごとの最後の演出時刻。
 * - `effectHistory`: 全部盛りの窓に入る演出の履歴。
 * - `lastJumboAt`: 最後の全部盛りの時刻。まだ出していなければ `null`。
 */
export type ComboState = Readonly<{
  receivedAtByReaction: Readonly<Partial<Record<ReactionId, readonly number[]>>>;
  lastEffectAtByReaction: Readonly<Partial<Record<ReactionId, number>>>;
  effectHistory: readonly ComboEffectRecord[];
  lastJumboAt: number | null;
}>;

/** ゲージの表示。`count` は窓の中の回数。 */
export type ComboGauge = Readonly<{ reaction: ReactionId; count: number }>;

/** 1 回の更新の出力。`effects` は今回出す演出、`jumbo` は全部盛りを出すかどうか。 */
export type ComboResult = Readonly<{
  effects: readonly ReactionId[];
  jumbo: boolean;
  gauges: readonly ComboGauge[];
  state: ComboState;
}>;

export const createComboState = (): ComboState => ({
  receivedAtByReaction: {},
  lastEffectAtByReaction: {},
  effectHistory: [],
  lastJumboAt: null,
});

const finiteOr = (value: number, fallback: number): number =>
  Number.isFinite(value) ? value : fallback;

/**
 * 追加 1 回ぶんと現在時刻から、出す演出とゲージ、更新後の状態を求める (設計書 8.5)。
 * 中で `Date.now()` は呼ばない。`addition` が `null` のときは時刻の経過だけを反映する
 * (ゲージが消える更新用)。演出は追加した種類についてだけ判定し、時刻が進んだだけでは出ない。
 * 窓の下限は含む (ちょうど窓だけ前の回数も数える)。クールダウンはちょうど間隔だけたてば解ける。
 * 入力の状態は変更しない。
 */
export const advanceCombo = (
  state: ComboState,
  addition: ComboAddition | null,
  now: number,
): ComboResult => {
  const at = finiteOr(now, 0);
  const effectiveNow = addition ? Math.max(at, finiteOr(addition.at, at)) : at;

  // 窓の外の受信時刻を整理し、追加ぶんを種類ごとの列に入れる。
  const windowStart = effectiveNow - COMBO_WINDOW_MS;
  const receivedAtByReaction: Partial<Record<ReactionId, readonly number[]>> = {};
  for (const reaction of REACTION_IDS) {
    const withinWindow = (state.receivedAtByReaction[reaction] ?? []).filter(
      (receivedAt) => Number.isFinite(receivedAt) && receivedAt >= windowStart,
    );
    const received =
      addition && addition.reaction === reaction && Number.isFinite(addition.at)
        ? [...withinWindow, addition.at].sort((a, b) => a - b)
        : withinWindow;
    if (received.length > 0) receivedAtByReaction[reaction] = received;
  }

  const gauges: ComboGauge[] = [];
  for (const reaction of REACTION_IDS) {
    const count = receivedAtByReaction[reaction]?.length ?? 0;
    if (count >= COMBO_GAUGE_MIN_COUNT) gauges.push({ reaction, count });
  }

  const jumboWindowStart = effectiveNow - JUMBO_WINDOW_MS;
  const effectHistory = state.effectHistory.filter(
    (record) => Number.isFinite(record.at) && record.at >= jumboWindowStart,
  );
  const lastEffectAtByReaction: Partial<Record<ReactionId, number>> = {
    ...state.lastEffectAtByReaction,
  };
  let lastJumboAt = state.lastJumboAt;
  let effects: readonly ReactionId[] = [];
  let jumbo = false;

  if (addition) {
    const reaction = addition.reaction;
    const count = receivedAtByReaction[reaction]?.length ?? 0;
    const lastEffectAt = lastEffectAtByReaction[reaction];
    const cooldownOver =
      lastEffectAt === undefined || effectiveNow - lastEffectAt >= COMBO_COOLDOWN_MS;
    if (count >= COMBO_TRIGGER_COUNT && cooldownOver) {
      effects = [reaction];
      lastEffectAtByReaction[reaction] = effectiveNow;
      effectHistory.push({ reaction, at: effectiveNow });
      const jumboCooldownOver =
        lastJumboAt === null || effectiveNow - lastJumboAt >= JUMBO_COOLDOWN_MS;
      const kindsInWindow = new Set(effectHistory.map((record) => record.reaction));
      if (kindsInWindow.size >= JUMBO_TRIGGER_KIND_COUNT && jumboCooldownOver) {
        jumbo = true;
        lastJumboAt = effectiveNow;
      }
    }
  }

  return {
    effects,
    jumbo,
    gauges,
    state: {
      receivedAtByReaction,
      lastEffectAtByReaction,
      effectHistory,
      lastJumboAt,
    },
  };
};
