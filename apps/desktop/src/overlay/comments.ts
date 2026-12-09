import { SUPERCHATS, flowDurationMs, type Comment, type Direction } from "@nico-dou/shared";
import { allocateLane, computeFlowRoute, flowFrames, laneCountFor } from "./flow";

/** 同時に画面に置けるコメントの上限 (設計書 8.2)。超えた分は流さない。 */
const MAX_COMMENTS_ON_SCREEN = 100;

// レーンは行 (横方向) と列 (縦方向) で共有する。斜めは入ってくる角ごとに別にする。
const lanePoolFor = (direction: Direction): string =>
  direction === "rtl" || direction === "ltr"
    ? "horizontal"
    : direction === "ttb" || direction === "btt"
      ? "vertical"
      : direction;

export const createCommentLayer = (stage: HTMLElement): { flow(comment: Comment): void } => {
  let commentsOnScreen = 0;
  const lastUsedByPool = new Map<string, readonly number[]>();

  const flow = (comment: Comment): void => {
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
    // レーンの解放 (remove と commentsOnScreen の減少) はアニメーションの終了で行う。
    // そのためコメントごとの時間にそのまま追随し、別のタイマーは要らない。
    // 向きごとの道の形 (まっすぐ・カーブ・ジグザグ) に合わせて少しずらしながら動かす。
    const amplitude = Math.min(textHeight * 0.8, 32);
    const frames = flowFrames(comment.direction, route, amplitude);
    const animation = node.animate(
      frames.map((frame) => ({
        transform: `translate(${frame.x}px, ${frame.y}px)`,
        offset: frame.offset,
      })),
      { duration: flowDurationMs(comment.flowSpeed), easing: "linear" },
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

  return { flow };
};
