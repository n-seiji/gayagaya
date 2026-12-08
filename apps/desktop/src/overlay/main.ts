import {
  COMBO_TRIGGER_COUNT,
  COMMENT_FLOW_DURATION_MS,
  REACTION_IDS,
  REACTIONS,
  SUPERCHATS,
  type Comment,
  type Direction,
  type ReactionCounts,
  type ReactionId,
} from "@nico-dou/shared";
import { advanceCombo, createComboState, type ComboGauge, type ComboResult } from "./combo";
import { playClapCrackers } from "./effects/clap";
import { playHeartEffect } from "./effects/heart";
import { playLaughEffect } from "./effects/laugh";
import { playPartyConfetti } from "./effects/party";
import { playThumbsupEffect } from "./effects/thumbsup";
import { playWowEffect } from "./effects/wow";
import { allocateLane, computeFlowRoute, laneCountFor } from "./flow";
import "./style.css";

// オーバーレイ窓の renderer。新しい comment だけを流す (snapshot は流さない。設計書 6.3)。
// 投稿された文字列は必ず textContent で描く。

/** 同時に画面に置けるコメントの上限 (設計書 8.2)。超えた分は流さない。 */
const MAX_COMMENTS_ON_SCREEN = 100;

/** 同時に画面に置けるリアクションの上限 (設計書 8.5)。超えた分は出さない。 */
const MAX_REACTIONS_ON_SCREEN = 80;

/** リアクションが浮いて消えるまでの時間 (ミリ秒、設計書 8.5)。 */
const REACTION_FLOAT_DURATION_MS = 2500;

const stage = document.getElementById("stage") as HTMLDivElement;

// コンボの判定と演出 (設計書 8.5)。判定はこの窓で行う。
let comboState = createComboState();

const playEffectByReaction: Record<ReactionId, (host: HTMLElement) => void> = {
  clap: playClapCrackers,
  laugh: playLaughEffect,
  party: playPartyConfetti,
  heart: playHeartEffect,
  wow: playWowEffect,
  thumbsup: playThumbsupEffect,
};

const playEffect = (reaction: ReactionId): void => {
  playEffectByReaction[reaction](stage);
};

const gaugeBox = document.createElement("div");
gaugeBox.className = "combo-gauges";
gaugeBox.style.display = "none";
stage.append(gaugeBox);
let lastGaugeKey = "";

const renderGauges = (gauges: readonly ComboGauge[]): void => {
  const key = gauges.map((gauge) => `${gauge.reaction}:${gauge.count}`).join(",");
  if (key === lastGaugeKey) return;
  lastGaugeKey = key;
  gaugeBox.replaceChildren();
  gaugeBox.style.display = gauges.length > 0 ? "flex" : "none";
  for (const gauge of gauges) {
    const emoji = REACTIONS.find((reaction) => reaction.id === gauge.reaction)?.emoji ?? "•";
    const row = document.createElement("div");
    row.className = "combo-gauge-row";
    const label = document.createElement("span");
    label.textContent = `${emoji} ×${gauge.count}`;
    const bar = document.createElement("div");
    bar.className = "combo-gauge-bar";
    const fill = document.createElement("div");
    fill.className = "combo-gauge-fill";
    fill.style.width = `${Math.min(100, (gauge.count / COMBO_TRIGGER_COUNT) * 100)}%`;
    bar.appendChild(fill);
    row.append(label, bar);
    gaugeBox.appendChild(row);
  }
};

/** 全部盛りの中央表示 (設計書 8.5)。3 秒出す。 */
const playJumboText = (): void => {
  const layer = document.createElement("div");
  layer.className = "effect-center";
  layer.setAttribute("aria-hidden", "true");
  const node = document.createElement("span");
  node.className = "effect-jumbo-text";
  node.textContent = "大盛り上がり！";
  layer.appendChild(node);
  stage.appendChild(layer);
  setTimeout(() => layer.remove(), 3000);
  node.animate(
    [
      { transform: "scale(0.5)", opacity: 0 },
      { transform: "scale(1.1)", opacity: 1, offset: 0.15 },
      { transform: "scale(1)", opacity: 1, offset: 0.25 },
      { transform: "scale(1)", opacity: 1, offset: 0.85 },
      { transform: "scale(1)", opacity: 0 },
    ],
    { duration: 3000, easing: "ease-out", fill: "backwards" },
  );
};

const applyComboResult = (result: ComboResult): void => {
  renderGauges(result.gauges);
  if (result.jumbo) {
    for (const reaction of REACTION_IDS) playEffect(reaction);
    playJumboText();
  } else {
    for (const effect of result.effects) playEffect(effect);
  }
};

let commentsOnScreen = 0;
// レーンは行 (横方向) と列 (縦方向) で共有する。斜めは入ってくる角ごとに別にする。
const lanePoolFor = (direction: Direction): string =>
  direction === "rtl" || direction === "ltr"
    ? "horizontal"
    : direction === "ttb" || direction === "btt"
      ? "vertical"
      : direction;
const lastUsedByPool = new Map<string, readonly number[]>();

const flowComment = (comment: Comment): void => {
  if (commentsOnScreen >= MAX_COMMENTS_ON_SCREEN) return;

  const node = document.createElement("div");
  node.className = "comment";
  if (comment.superchatAmount !== null) {
    const superchat = SUPERCHATS.find((s) => s.amount === comment.superchatAmount);
    if (superchat) node.style.color = superchat.color;
  }
  node.textContent = comment.body;
  stage.append(node);

  // 要素を置いてから測る (設計書 8.2 の flow.ts への入力)。
  const textWidth = node.offsetWidth;
  const textHeight = node.offsetHeight;
  const screenWidth = window.innerWidth;
  const screenHeight = window.innerHeight;
  const laneCount = laneCountFor(
    comment.direction,
    screenWidth,
    screenHeight,
    textWidth,
    textHeight,
  );
  const pool = lanePoolFor(comment.direction);
  const allocation = allocateLane(lastUsedByPool.get(pool) ?? [], laneCount, Date.now());
  lastUsedByPool.set(pool, allocation.lastUsedAt);
  const route = computeFlowRoute({
    direction: comment.direction,
    screenWidth,
    screenHeight,
    textWidth,
    textHeight,
    lane: allocation.lane,
  });

  commentsOnScreen += 1;
  const animation = node.animate(
    [
      { transform: `translate(${route.start.x}px, ${route.start.y}px)` },
      { transform: `translate(${route.end.x}px, ${route.end.y}px)` },
    ],
    { duration: COMMENT_FLOW_DURATION_MS, easing: "linear" },
  );
  let removed = false;
  const remove = (): void => {
    if (removed) return;
    removed = true;
    commentsOnScreen -= 1;
    node.remove();
  };
  animation.onfinish = remove;
  animation.oncancel = remove;
};

let reactionsOnScreen = 0;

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
      {
        transform: `translate(${sway}px, ${screenHeight * 0.55}px)`,
        opacity: 1,
        offset: 0.2,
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

const flowReactions = (counts: ReactionCounts): void => {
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
  renderGauges(result.gauges);
}, 250);

window.nicoDou.onServerEvent((event) => {
  if (event.type === "comment") flowComment(event.comment);
  else if (event.type === "reaction") flowReactions(event.counts);
});
