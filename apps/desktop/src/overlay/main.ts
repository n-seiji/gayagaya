import {
  HIGH_SUPERCHAT_MIN_AMOUNT_YEN,
  SUPERCHAT_CONFETTI_MIN_AMOUNT_YEN,
  SUPERCHAT_TOTAL_MILESTONE_DISPLAY_MS,
} from "@nico-dou/shared";
import { playCenterText } from "./centerText";
import { createCommentLayer } from "./comments";
import { playClapCrackers } from "./effects/clap";
import { playPartyConfetti } from "./effects/party";
import { createGaugeLayer } from "./gauges";
import {
  applyMilestoneSnapshot,
  applyMilestoneUser,
  createMilestoneTrackingState,
} from "./milestones";
import { createReactionLayer } from "./reactions";
import { createSpotlightLayer } from "./spotlight";
import "./style.css";

// オーバーレイ窓の renderer。新しい comment だけを流す (snapshot は合計の基準だけに使い、流さない。設計書 6.3、8.6)。
// 投稿された文字列は必ず textContent で描く。

const stage = document.getElementById("stage") as HTMLDivElement;

const comments = createCommentLayer(stage);
const spotlight = createSpotlightLayer(stage);
const gauges = createGaugeLayer(stage);
const reactions = createReactionLayer(stage, {
  renderGauges: gauges.render,
  playCenterText: (text, durationMs) => playCenterText(stage, text, durationMs),
});

// 合計金額の追跡 (設計書 8.6)。snapshot は基準だけにし、祝わない。
let milestoneTrackingState = createMilestoneTrackingState();

window.nicoDou.onServerEvent((event) => {
  if (event.type === "comment") {
    comments.flow(event.comment);
    const amount = event.comment.superchatAmount;
    if (amount !== null && amount >= HIGH_SUPERCHAT_MIN_AMOUNT_YEN) {
      spotlight.enqueue(event.comment);
    }
    if (amount !== null && amount >= SUPERCHAT_CONFETTI_MIN_AMOUNT_YEN) {
      playPartyConfetti(stage);
    }
  } else if (event.type === "reaction") {
    reactions.flow(event.counts);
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
