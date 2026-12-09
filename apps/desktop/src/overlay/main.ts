import {
  HEAT_COMMENT_WEIGHT,
  HEAT_REACTION_WEIGHT,
  HIGH_SUPERCHAT_MIN_AMOUNT_YEN,
  SUPERCHAT_CONFETTI_MIN_AMOUNT_YEN,
  SUPERCHAT_TOTAL_MILESTONE_DISPLAY_MS,
} from "@nico-dou/shared";
import { playCenterText } from "./centerText";
import { createCommentLayer } from "./comments";
import { playClapCrackers } from "./effects/clap";
import { playPartyConfetti } from "./effects/party";
import { createFeverLayer } from "./fever";
import { createGaugeLayer } from "./gauges";
import { advanceHeat, createHeatState, type HeatEvent } from "./heat";
import {
  applyMilestoneSnapshot,
  applyMilestoneUser,
  createMilestoneTrackingState,
} from "./milestones";
import { createReactionLayer } from "./reactions";
import { createSpotlightLayer } from "./spotlight";
import "./style.css";
import { visibleHeightPx } from "./viewport";

// オーバーレイ窓の renderer。新しい comment だけを流す (snapshot は合計の基準だけに使い、流さない。設計書 6.3、8.6)。
// 投稿された文字列は必ず textContent で描く。

const stage = document.getElementById("stage") as HTMLDivElement;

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

const comments = createCommentLayer(stage, {
  onBarrageWall: () => playCenterText(stage, "弾幕！", BARRAGE_STAMP_MS, "effect-stamp-text"),
});
const fever = createFeverLayer(stage);
const spotlight = createSpotlightLayer(stage);
const gauges = createGaugeLayer(stage);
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
    playCenterText(stage, "FEVER!!", FEVER_TEXT_MS);
    playPartyConfetti(stage);
  }
  if (result.left) fever.leave();
};
setInterval(() => applyHeat(null), HEAT_TICK_MS);

// 合計金額の追跡 (設計書 8.6)。snapshot は基準だけにし、祝わない。
let milestoneTrackingState = createMilestoneTrackingState();

window.nicoDou.onServerEvent((event) => {
  if (event.type === "comment") {
    comments.flow(event.comment);
    applyHeat({ at: Date.now(), weight: HEAT_COMMENT_WEIGHT });
    const amount = event.comment.superchatAmount;
    if (amount !== null && amount >= HIGH_SUPERCHAT_MIN_AMOUNT_YEN) {
      spotlight.enqueue(event.comment);
    }
    if (amount !== null && amount >= SUPERCHAT_CONFETTI_MIN_AMOUNT_YEN) {
      playPartyConfetti(stage);
    }
  } else if (event.type === "reaction") {
    reactions.flow(event.counts);
    const total = Object.values(event.counts).reduce((sum, count) => sum + (count ?? 0), 0);
    applyHeat({ at: Date.now(), weight: total * HEAT_REACTION_WEIGHT });
  } else if (event.type === "snapshot") {
    // 合計の基準だけにする。snapshot のコメントは流さない (設計書 6.3、8.6)。
    milestoneTrackingState = applyMilestoneSnapshot(milestoneTrackingState, event.users);
  } else if (event.type === "user") {
    const result = applyMilestoneUser(milestoneTrackingState, event.user);
    milestoneTrackingState = result.state;
    if (result.milestone !== null) {
      playClapCrackers(stage);
      playCenterText(
        stage,
        `合計 ${result.milestone.toLocaleString("ja-JP")} 円 突破`,
        SUPERCHAT_TOTAL_MILESTONE_DISPLAY_MS,
      );
    }
  }
});
