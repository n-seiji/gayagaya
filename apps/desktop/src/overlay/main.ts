import {
  COMMENT_FLOW_DURATION_MS,
  REACTIONS,
  SUPERCHATS,
  type Comment,
  type Direction,
  type ReactionCounts,
} from "@nico-dou/shared";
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

// 1 回ぶんの表示 (設計書 8.5): 画面の下端から上へ浮かせながら消す。コンボの判定はフェーズ8。
const floatReaction = (emoji: string): void => {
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
      delay: Math.random() * 1000,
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
  for (const reaction of REACTIONS) {
    const count = counts[reaction.id] ?? 0;
    for (let i = 0; i < count; i += 1) {
      floatReaction(reaction.emoji);
    }
  }
};

window.nicoDou.onServerEvent((event) => {
  if (event.type === "comment") flowComment(event.comment);
  else if (event.type === "reaction") flowReactions(event.counts);
});
