import {
  BARRAGE_WALL_COPIES,
  BARRAGE_WALL_SPREAD_MS,
  SUPERCHATS,
  flowDurationMs,
  type Comment,
  type Direction,
  type FlowSpeed,
} from "@gayagaya/shared";
import { canShow, type NodeKind } from "./capacity";
import { advanceBarrage, barrageKey, createBarrageState } from "./barrage";
import { computeFlowRoute, flowFrames, wobbleFor, type FlowRoute } from "./flow";
import { laneGridFor, laneRequestFor, pickLane, type LaneState } from "./lanes";
import { commentAppearance } from "./textStyle";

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
/** 「！！」のコメントが出るときの、大きく出て元の大きさに戻る時間 (ミリ秒)。 */
const PUNCH_MS = 280;
/** 出現の勢いの初めの大きさ (元の大きさに対する倍率)。 */
const PUNCH_SCALE = 1.4;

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
  /** 本物のコメントか、残像・弾幕の複製か。複製は先に枠を使い切らない。 */
  kind: NodeKind;
  /** 出現のときに大きく出る (「！！」のコメント)。 */
  punch: boolean;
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

const createNode = (spec: FlowNodeSpec): Readonly<{ node: HTMLElement; text: HTMLElement }> => {
  const node = document.createElement("div");
  node.className = spec.classNames;
  node.style.fontSize = `${spec.fontSizePx}px`;
  if (spec.color) node.style.color = spec.color;
  // 出現の勢いは文字だけを拡大する。外側の箱を拡大すると、移動 (translate) の座標まで倍になる。
  const text = document.createElement("span");
  text.style.display = "inline-block";
  text.textContent = spec.body;
  node.append(text);
  return { node, text };
};

/**
 * 道に沿って流す。終わったら onEnd を呼ぶ。
 * 出現の勢いは内側の文字 (text) だけに掛け、移動 (node の transform) と同じ delay で並べて動かす。
 */
const startFlow = (
  node: HTMLElement,
  text: HTMLElement,
  spec: FlowNodeSpec,
  route: FlowRoute,
  textHeight: number,
  waitMs: number,
  onEnd: () => void,
): void => {
  const durationMs = flowDurationMs(spec.flowSpeed);
  // 空き待ちの間は最初のキーフレーム (画面の外) で隠す。
  const delay = spec.delayMs + waitMs;
  if (spec.punch) {
    text.style.transformOrigin = "left center";
    text.animate([{ transform: `scale(${PUNCH_SCALE})` }, { transform: "scale(1)" }], {
      duration: PUNCH_MS,
      delay,
      easing: "ease-out",
      fill: "backwards",
    });
  }
  const frames = flowFrames(spec.direction, route, wobbleFor(textHeight));
  const animation = node.animate(
    frames.map((frame) => ({
      transform: `translate(${frame.x}px, ${frame.y}px)`,
      offset: frame.offset,
    })),
    { duration: durationMs, delay, easing: "linear", fill: "backwards" },
  );
  animation.onfinish = onEnd;
  animation.oncancel = onEnd;
};

export const createCommentLayer = (
  stage: HTMLElement,
  hooks: CommentLayerHooks,
): { flow(comment: Comment): void } => {
  let commentsOnScreen = 0;
  const lanesByPool = new Map<string, LaneState>();
  // 弾幕の判定は表示用の複製を数えない。投稿されたコメントだけを入れる。
  let barrageState = createBarrageState();

  /** 置けたら true。枠が埋まっていて置けなかったら false。 */
  const renderNode = (spec: FlowNodeSpec): boolean => {
    if (!canShow(spec.kind, commentsOnScreen)) return false;

    const { node, text } = createNode(spec);
    stage.append(node);

    // 要素を置いてから測る (設計書 8.2 の flow.ts への入力)。
    const textWidth = node.offsetWidth;
    const textHeight = node.offsetHeight;
    const screenWidth = stage.clientWidth;
    const screenHeight = stage.clientHeight;
    const startAt = Date.now() + spec.delayMs;
    const pool = lanePoolFor(spec.direction);
    const allocation = pickLane(
      lanesByPool.get(pool) ?? [],
      laneGridFor(spec.direction, screenWidth, screenHeight),
      laneRequestFor(spec.direction, {
        screenWidth,
        screenHeight,
        textWidth,
        textHeight,
        durationMs: flowDurationMs(spec.flowSpeed),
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
      wobblePx: wobbleFor(textHeight),
    });

    // 遅れて出るものも、置いた時点で数える。解放はアニメーションの終了で行うので別のタイマーは要らない。
    commentsOnScreen += 1;
    let removed = false;
    startFlow(node, text, spec, route, textHeight, allocation.waitMs, () => {
      if (removed) return;
      removed = true;
      commentsOnScreen -= 1;
      node.remove();
    });
    return true;
  };

  const flow = (comment: Comment): void => {
    const appearance = commentAppearance(comment.body, comment.superchatAmount, comment.textSize);
    const superchat = SUPERCHATS.find((s) => s.amount === comment.superchatAmount);
    const barrage = advanceBarrage(barrageState, barrageKey(comment.body), Date.now());
    barrageState = barrage.state;

    const base = {
      body: comment.body,
      direction: comment.direction,
      flowSpeed: comment.flowSpeed,
      color: superchat?.color ?? null,
      classNames: `comment ${appearance.mood.className}`,
      kind: "original" as const,
      punch: appearance.mood.id === "shout",
      delayMs: 0,
    };
    const baseSizePx = appearance.size.fontSizePx;
    const levelScale = Math.min(1 + LEVEL_SCALE_STEP * (barrage.level - 1), MAX_LEVEL_SCALE);
    renderNode({ ...base, fontSizePx: baseSizePx * levelScale });

    for (const delayMs of sortedDelays(barrage.echoes, ...ECHO_DELAY_RANGE_MS)) {
      renderNode({
        ...base,
        kind: "copy",
        punch: false,
        classNames: `${base.classNames} comment--echo`,
        fontSizePx: baseSizePx * ECHO_SCALE,
        delayMs,
      });
    }
    if (barrage.wall) {
      const wallDelays = sortedDelays(
        BARRAGE_WALL_COPIES,
        WALL_MIN_DELAY_MS,
        BARRAGE_WALL_SPREAD_MS,
      );
      const placed = wallDelays.filter((delayMs) =>
        renderNode({ ...base, kind: "copy", punch: false, fontSizePx: baseSizePx, delayMs }),
      );
      // 枠が埋まって 1 つも置けなかったときは、壁が無いのに「弾幕！」だけ出さない。
      if (placed.length > 0) hooks.onBarrageWall(comment.body);
    }
  };

  return { flow };
};
