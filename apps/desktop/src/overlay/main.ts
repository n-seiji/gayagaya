import {
  HEAT_COMMENT_WEIGHT,
  HEAT_REACTION_WEIGHT,
  HIGH_SUPERCHAT_MIN_AMOUNT,
  SUPERCHAT_CONFETTI_MIN_AMOUNT,
  SUPERCHAT_TOTAL_MILESTONE_DISPLAY_MS,
  formatAmount,
} from "@gayagaya/shared";
import { commentOpacity } from "../shared/commentOpacity";
import { playCenterText } from "./centerText";
import { createCommentLayer } from "./comments";
import { playClapCrackers } from "./effects/clap";
import { playPartyConfetti } from "./effects/party";
import { createFeverLayer } from "./fever";
import { createGaugeLayer } from "./gauges";
import { advanceHeat, createHeatState, type HeatEvent } from "./heat";
import { applyMilestoneComment, baselineMilestoneState } from "./milestones";
import { createQuizLayer } from "./quiz";
import { createReactionLayer } from "./reactions";
import { createSoundEngine } from "./sound/engine";
import { createSpotlightLayer } from "./spotlight";
import "./style.css";
import { locale, t } from "./texts";
import { visibleHeightPx } from "./viewport";

// オーバーレイ窓の renderer。今届いた comment だけを流す。読み込んだ履歴は合計の基準だけに使い、流さない (設計書 6.3、8.6)。
// 投稿された文字列は必ず textContent で描く。

document.documentElement.lang = locale;

const stage = document.getElementById("stage") as HTMLDivElement;
// main からの最初の設定より先にコメントが届くこともあるので、既定の濃さを先に入れておく (CSS には既定を持たない)。
stage.style.setProperty("--comment-opacity", String(commentOpacity(true)));

// 描画の領域を、窓のうち画面に見えている高さに合わせる (下端の見切れを防ぐ)。
const fitStageToScreen = (): void => {
  const height = visibleHeightPx({
    screenY: window.screenY,
    innerHeight: window.innerHeight,
    screenHeight: window.screen.height,
  });
  stage.style.height = `${height}px`;
};
fitStageToScreen();
window.addEventListener("resize", fitStageToScreen);

const BARRAGE_STAMP_MS = 1200;
const FEVER_TEXT_MS = 2000;
/** 時間の経過だけで FEVER が終わるよう、盛り上がりを再計算する間隔 (ミリ秒)。 */
const HEAT_TICK_MS = 500;

const sound = createSoundEngine();

const comments = createCommentLayer(stage, {
  onBarrageWall: () => {
    playCenterText(stage, "弾幕！", BARRAGE_STAMP_MS, "effect-stamp-text");
    sound.play("barrage");
  },
});
const fever = createFeverLayer(stage);
// 音は、カードが画面に出る瞬間に鳴らす。
const spotlight = createSpotlightLayer(stage, { onShow: () => sound.play("highTip") });
const gauges = createGaugeLayer(stage);
const quiz = createQuizLayer(stage, sound);
const reactions = createReactionLayer(stage, {
  renderGauges: gauges.render,
  playCenterText: (text, durationMs) => playCenterText(stage, text, durationMs),
});

// 盛り上がり (設計書 8.7)。コメントとリアクションの勢いで FEVER に入り、勢いが落ちると終わる。
let heatState = createHeatState();
const applyHeat = (addition: HeatEvent | null): void => {
  const result = advanceHeat(heatState, addition, Date.now());
  heatState = result.state;
  if (result.entered) {
    fever.enter();
    playCenterText(stage, t.feverShout, FEVER_TEXT_MS);
    playPartyConfetti(stage);
    sound.play("fever");
  }
  if (result.left) fever.leave();
};
setInterval(() => applyHeat(null), HEAT_TICK_MS);

// 合計金額の追跡 (設計書 8.6)。履歴は基準だけにし、祝わない。
let milestoneTrackingState = baselineMilestoneState([]);

const celebrateMilestone = (milestone: number): void => {
  playClapCrackers(stage);
  playCenterText(
    stage,
    t.superchatTotalShout(formatAmount(milestone)),
    SUPERCHAT_TOTAL_MILESTONE_DISPLAY_MS,
  );
  sound.play("milestone");
};

window.gayagaya.onOverlayEvent((event) => {
  if (event.type === "history") {
    milestoneTrackingState = baselineMilestoneState(event.comments);
  } else if (event.type === "comment") {
    comments.flow(event.comment);
    applyHeat({ at: Date.now(), weight: HEAT_COMMENT_WEIGHT });
    const amount = event.comment.superchatAmount;
    if (amount !== null && amount >= HIGH_SUPERCHAT_MIN_AMOUNT) {
      spotlight.enqueue(event.comment);
    }
    if (amount !== null && amount >= SUPERCHAT_CONFETTI_MIN_AMOUNT) {
      playPartyConfetti(stage);
    }
    const result = applyMilestoneComment(milestoneTrackingState, event.comment);
    milestoneTrackingState = result.state;
    if (result.milestone !== null) celebrateMilestone(result.milestone);
  } else if (event.type === "sound") {
    sound.setEnabled(event.enabled);
  } else if (event.type === "comment-see-through") {
    // 画面に出ている文字にも効くよう、各文字ではなく stage の変数で切り替える。
    stage.style.setProperty("--comment-opacity", String(commentOpacity(event.enabled)));
  } else if (event.type === "quiz") {
    quiz.show(event.view);
  } else {
    reactions.flow(event.counts);
    const total = Object.values(event.counts).reduce((sum, count) => sum + (count ?? 0), 0);
    applyHeat({ at: Date.now(), weight: total * HEAT_REACTION_WEIGHT });
  }
});

void window.gayagaya.ready().catch((error: unknown) => console.error(error));
