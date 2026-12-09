import { REACTION_IDS, REACTIONS, type ReactionCounts } from "@nico-dou/shared";
import { advanceCombo, createComboState, type ComboGauge, type ComboResult } from "./combo";
import { playEffectByReaction } from "./effects";

/** 同時に画面に置けるリアクションの上限 (設計書 8.5)。超えた分は出さない。 */
const MAX_REACTIONS_ON_SCREEN = 80;

/** リアクションが浮いて消えるまでの時間 (ミリ秒、設計書 8.5)。 */
const REACTION_FLOAT_DURATION_MS = 2500;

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
      deps.playCenterText("大盛り上がり！", 3000);
    } else {
      for (const effect of result.effects) playEffectByReaction[effect](stage);
    }
  };

  // 1 回ぶんの表示 (設計書 8.5): 画面の下端から上へ浮かせながら消す。
  const floatReaction = (emoji: string, delayMs: number): void => {
    if (reactionsOnScreen >= MAX_REACTIONS_ON_SCREEN) return;

    const node = document.createElement("div");
    node.className = "reaction-emoji";
    node.textContent = emoji;
    const screenWidth = window.innerWidth;
    const screenHeight = window.innerHeight;
    node.style.left = `${Math.random() * Math.max(0, screenWidth - 48)}px`;
    stage.append(node);

    reactionsOnScreen += 1;
    const sway = 8 + Math.random() * 12;
    const animation = node.animate(
      [
        { transform: `translate(0px, ${screenHeight}px)`, opacity: 0 },
        // 画面の下端を抜けるまでは見せない (縁で絵文字が切れて見えないように)。
        { transform: `translate(0px, ${screenHeight - 80}px)`, opacity: 0, offset: 0.1 },
        {
          transform: `translate(${sway}px, ${screenHeight * 0.55}px)`,
          opacity: 1,
          offset: 0.25,
        },
        {
          transform: `translate(${-sway}px, ${screenHeight * 0.25}px)`,
          opacity: 1,
          offset: 0.6,
        },
        { transform: "translate(0px, -64px)", opacity: 0 },
      ],
      {
        duration: REACTION_FLOAT_DURATION_MS,
        // まとめて届く分を 1 秒の中に散らす (設計書 8.5)。遅延中は最初のキーフレームで隠す。
        delay: delayMs,
        easing: "ease-out",
        fill: "backwards",
      },
    );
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
        floatReaction(reaction.emoji, delayMs);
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
