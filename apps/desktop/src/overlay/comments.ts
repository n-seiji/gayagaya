import {
  BARRAGE_WALL_COPIES,
  BARRAGE_WALL_SPREAD_MS,
  SUPERCHATS,
  flowDurationMs,
  type Comment,
  type Direction,
  type FlowSpeed,
} from "@nico-dou/shared";
import { advanceBarrage, barrageKey, createBarrageState } from "./barrage";
import { computeFlowRoute, flowFrames } from "./flow";
import { laneGridFor, laneRequestFor, pickLane, type LaneState } from "./lanes";
import { commentAppearance } from "./textStyle";

/** 同時に画面に置けるコメントの上限 (設計書 8.2)。超えた分は流さない。 */
const MAX_COMMENTS_ON_SCREEN = 100;
/** 同じ文面が重なるごとに、元のコメントを大きくする割合。 */
const LEVEL_SCALE_STEP = 0.12;
/** 重なりで大きくなる上限 (元の大きさに対する倍率)。 */
const MAX_LEVEL_SCALE = 1.5;
/** 残像の大きさ (元の大きさに対する倍率)。 */
const ECHO_SCALE = 0.8;
/** 残像が元のコメントから遅れて出る範囲 (ミリ秒)。 */
const ECHO_DELAY_RANGE_MS = [150, 700] as const;
/** 弾幕の複製が出始める最も早い遅れ (ミリ秒)。元のコメントと同時には出さない。 */
const WALL_MIN_DELAY_MS = 100;
/** 道を曲げるときのずれの上限 (px)。隣のレーンを大きく越えないようにする。 */
const MAX_WOBBLE_PX = 24;
/** 文字の高さに対するずれの割合。 */
const WOBBLE_RATIO = 0.6;

// レーンは行 (横方向) と列 (縦方向) で共有する。斜めは入ってくる角ごとに別にする。
const lanePoolFor = (direction: Direction): string =>
  direction === "rtl" || direction === "ltr"
    ? "horizontal"
    : direction === "ttb" || direction === "btt"
      ? "vertical"
      : direction;

/** 画面に 1 つ流すコメントの指定。元のコメント、残像、弾幕の複製で共通。 */
type FlowNodeSpec = Readonly<{
  body: string;
  direction: Direction;
  flowSpeed: FlowSpeed;
  color: string | null;
  fontSizePx: number;
  classNames: string;
  /** 流し始めるまでの遅れ (ミリ秒)。レーンの空き待ちはこれとは別に足される。 */
  delayMs: number;
}>;

export type CommentLayerHooks = Readonly<{
  /** 同じ文面で画面を埋める弾幕が始まったとき。 */
  onBarrageWall: (body: string) => void;
}>;

/** 遅れを小さい順に count 個。先に出るものから順にレーンを取らせるため。 */
const sortedDelays = (count: number, minMs: number, maxMs: number): readonly number[] =>
  Array.from({ length: count }, () => minMs + Math.random() * (maxMs - minMs)).sort(
    (a, b) => a - b,
  );

export const createCommentLayer = (
  stage: HTMLElement,
  hooks: CommentLayerHooks,
): { flow(comment: Comment): void } => {
  let commentsOnScreen = 0;
  const lanesByPool = new Map<string, LaneState>();
  // 弾幕の判定は表示用の複製を数えない。投稿されたコメントだけを入れる。
  let barrageState = createBarrageState();

  const renderNode = (spec: FlowNodeSpec): void => {
    if (commentsOnScreen >= MAX_COMMENTS_ON_SCREEN) return;

    const node = document.createElement("div");
    node.className = spec.classNames;
    node.style.fontSize = `${spec.fontSizePx}px`;
    if (spec.color) node.style.color = spec.color;
    // 待っている間は見えないので、出現の勢い (CSS) も流れ始めに合わせる。
    if (spec.delayMs > 0) node.style.animationDelay = `${spec.delayMs}ms`;
    node.textContent = spec.body;
    stage.append(node);

    // 要素を置いてから測る (設計書 8.2 の flow.ts への入力)。
    const textWidth = node.offsetWidth;
    const textHeight = node.offsetHeight;
    const screenWidth = window.innerWidth;
    const screenHeight = window.innerHeight;
    const durationMs = flowDurationMs(spec.flowSpeed);
    const startAt = Date.now() + spec.delayMs;
    const grid = laneGridFor(spec.direction, screenWidth, screenHeight);
    const pool = lanePoolFor(spec.direction);
    const allocation = pickLane(
      lanesByPool.get(pool) ?? [],
      grid,
      laneRequestFor(spec.direction, {
        screenWidth,
        screenHeight,
        textWidth,
        textHeight,
        now: startAt,
        durationMs,
      }),
      startAt,
      Math.random,
    );
    lanesByPool.set(pool, allocation.state);
    const route = computeFlowRoute({
      direction: spec.direction,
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
    const amplitude = Math.min(textHeight * WOBBLE_RATIO, MAX_WOBBLE_PX);
    const frames = flowFrames(spec.direction, route, amplitude);
    const animation = node.animate(
      frames.map((frame) => ({
        transform: `translate(${frame.x}px, ${frame.y}px)`,
        offset: frame.offset,
      })),
      // 空き待ちの間は最初のキーフレーム (画面の外) で隠す。
      {
        duration: durationMs,
        delay: spec.delayMs + allocation.waitMs,
        easing: "linear",
        fill: "backwards",
      },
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

  const flow = (comment: Comment): void => {
    const appearance = commentAppearance(comment.body, comment.superchatAmount);
    const superchat = SUPERCHATS.find((s) => s.amount === comment.superchatAmount);
    const barrage = advanceBarrage(barrageState, barrageKey(comment.body), Date.now());
    barrageState = barrage.state;

    const base = {
      body: comment.body,
      direction: comment.direction,
      flowSpeed: comment.flowSpeed,
      color: superchat?.color ?? null,
      classNames: `comment ${appearance.mood.className}`,
      delayMs: 0,
    };
    const baseSizePx = appearance.size.fontSizePx;
    const levelScale = Math.min(1 + LEVEL_SCALE_STEP * (barrage.level - 1), MAX_LEVEL_SCALE);
    renderNode({ ...base, fontSizePx: baseSizePx * levelScale });

    for (const delayMs of sortedDelays(barrage.echoes, ...ECHO_DELAY_RANGE_MS)) {
      renderNode({
        ...base,
        classNames: `${base.classNames} comment--echo`,
        fontSizePx: baseSizePx * ECHO_SCALE,
        delayMs,
      });
    }
    if (barrage.wall) {
      for (const delayMs of sortedDelays(
        BARRAGE_WALL_COPIES,
        WALL_MIN_DELAY_MS,
        BARRAGE_WALL_SPREAD_MS,
      )) {
        renderNode({ ...base, fontSizePx: baseSizePx, delayMs });
      }
      hooks.onBarrageWall(comment.body);
    }
  };

  return { flow };
};
