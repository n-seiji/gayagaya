import { REACTION_IDS, REACTIONS, type ReactionCounts, type ReactionId } from "@gayagaya/shared";
import { prefersReducedMotion } from "./motion";
import { advanceCombo, createComboState, type ComboGauge, type ComboResult } from "./combo";
import { playEffectByReaction } from "./effects";
import { REACTION_SIZE_RANGE_PX, reactionMotion } from "./reactionMotion";

/** 同時に画面に置けるリアクションの上限 (設計書 8.5)。超えた分は出さない。 */
const MAX_REACTIONS_ON_SCREEN = 80;

const randomBetween = (range: readonly [number, number]): number =>
  range[0] + Math.random() * (range[1] - range[0]);

export type ReactionLayerDeps = Readonly<{
  renderGauges: (gauges: readonly ComboGauge[]) => void;
  playCenterText: (text: string, durationMs: number) => void;
}>;

export const createReactionLayer = (
  stage: HTMLElement,
  deps: ReactionLayerDeps,
): { flow(counts: ReactionCounts): void } => {
  // コンボの判定と演出 (設計書 8.5)。判定はこの窓で行う。
  let comboState = createComboState();
  let reactionsOnScreen = 0;

  const applyComboResult = (result: ComboResult): void => {
    deps.renderGauges(result.gauges);
    if (result.jumbo) {
      for (const reaction of REACTION_IDS) playEffectByReaction[reaction](stage);
      deps.playCenterText("ON FIRE!", 3000);
    } else {
      for (const effect of result.effects) playEffectByReaction[effect](stage);
    }
  };

  // 1 回ぶんの表示 (設計書 8.5): 絵文字ごとの動きで、出して消す。
  const floatReaction = (reaction: ReactionId, emoji: string, delayMs: number): void => {
    if (reactionsOnScreen >= MAX_REACTIONS_ON_SCREEN) return;

    const node = document.createElement("div");
    node.className = "reaction-emoji";
    node.textContent = emoji;
    const size = randomBetween(REACTION_SIZE_RANGE_PX);
    const motion = reactionMotion({
      reaction,
      screen: { width: stage.clientWidth, height: stage.clientHeight },
      size,
      random: Math.random,
      reduced: prefersReducedMotion(),
    });
    node.style.fontSize = `${size}px`;
    node.style.left = `${motion.left}px`;
    stage.append(node);

    reactionsOnScreen += 1;
    const animation = node.animate(motion.frames, {
      duration: motion.durationMs,
      // まとめて届く分を 1 秒の中に散らす (設計書 8.5)。遅延中は最初のキーフレームで隠す。
      delay: delayMs,
      easing: motion.easing,
      fill: "backwards",
    });
    let removed = false;
    const remove = (): void => {
      if (removed) return;
      removed = true;
      reactionsOnScreen -= 1;
      node.remove();
    };
    animation.onfinish = remove;
    animation.oncancel = remove;
  };

  const flow = (counts: ReactionCounts): void => {
    const receivedAt = Date.now();
    for (const reaction of REACTIONS) {
      const count = counts[reaction.id] ?? 0;
      for (let i = 0; i < count; i += 1) {
        // 出す時刻を 1 秒の中に散らし、その時刻でコンボにも数える (設計書 8.5)。
        const delayMs = Math.random() * 1000;
        const shownAt = receivedAt + delayMs;
        // 同時 80 個の上限の確認 (floatReaction) より前に登録する。
        // 上限を超えて出さない分もコンボの数には数える。
        const result = advanceCombo(comboState, { reaction: reaction.id, at: shownAt }, shownAt);
        comboState = result.state;
        applyComboResult(result);
        floatReaction(reaction.id, reaction.emoji, delayMs);
      }
    }
  };

  // 時間の経過だけでゲージを消すため、追加なしで定期的に再計算する (設計書 8.5)。
  setInterval(() => {
    const result = advanceCombo(comboState, null, Date.now());
    comboState = result.state;
    deps.renderGauges(result.gauges);
  }, 250);

  return { flow };
};
