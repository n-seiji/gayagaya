import {
  COMMENT_FLOW_DURATION_MS,
  SUPERCHATS,
  type Comment,
  type Direction,
} from "@nico-dou/shared";
import { allocateLane, computeFlowRoute, laneCountFor } from "./flow";
import "./style.css";

// オーバーレイ窓の renderer。新しい comment だけを流す (snapshot は流さない。設計書 6.3)。
// 投稿された文字列は必ず textContent で描く。

/** 同時に画面に置けるコメントの上限 (設計書 8.2)。超えた分は流さない。 */
const MAX_COMMENTS_ON_SCREEN = 100;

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

window.nicoDou.onServerEvent((event) => {
  if (event.type === "comment") flowComment(event.comment);
});
