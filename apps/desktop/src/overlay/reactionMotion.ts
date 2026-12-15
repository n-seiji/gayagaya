import type { ReactionId } from "@gayagaya/shared";

/** 浮かぶ絵文字の大きさの範囲 (px)。大きさを散らして、まとめて出たときに単調にしない。 */
export const REACTION_SIZE_RANGE_PX = [54, 94] as const;

export type ReactionMotion = Readonly<{
  frames: Keyframe[];
  durationMs: number;
  easing: string;
  /** 絵文字の置き場所 (CSS の left、px)。top は 0 で、縦の位置は transform で決める。 */
  left: number;
}>;

export type ReactionMotionInput = Readonly<{
  reaction: ReactionId;
  screen: Readonly<{ width: number; height: number }>;
  /** 絵文字の大きさ (px)。 */
  size: number;
  /** 0 以上 1 未満の乱数。テストで差し替える。 */
  random: () => number;
  /** 動きを減らす設定か。true なら、まっすぐ浮かせるだけにする。 */
  reduced: boolean;
}>;

type Range = readonly [min: number, max: number];

/** ある瞬間の姿勢。t は 0 (出た瞬間) から 1 (消える瞬間)。 */
type Pose = Readonly<{ x: number; y: number; rotate: number; scaleX: number; scaleY: number }>;

type Plan = Readonly<{
  durationMs: number;
  left: number;
  pose: (t: number) => Pose;
  /** この t から透明にしていく。省くと最後まで透明にしない (画面の外で終わる動き用)。 */
  fadeOutFrom?: number;
}>;

type Context = Readonly<{
  width: number;
  height: number;
  size: number;
  between: (range: Range) => number;
  randomLeft: () => number;
}>;

const REDUCED_DURATION_MS = 2500;

/** 出現時の「ぽんっ」。小さい点から膨らみ、行き過ぎてから 1 に落ち着く。 */
const POP_FROM_SCALE = 0.2;
const POP_PEAK_SCALE = 1.2;
const POP_PEAK_MS = 100;
const POP_END_MS = 250;
/** 透明から見えるまでの時間。ぽんっの最中に見えるようにする。 */
const FADE_IN_MS = 60;

/** 横切る動きが、画面の端の外から始めて外で終えるための余白 (px)。 */
const OFFSCREEN_MARGIN_PX = 20;

const SAMPLE_COUNT = 60;

const SWAY_RANGE_PX = [8, 20] as const;

const CRAB_HOP_PX = 10;
const CRAB_JITTER_PX = 6;
const CRAB_JITTER_CYCLES = 12;
const CRAB_HOP_CYCLES = 9;
const CRAB_DURATION_MS = [2500, 3200] as const;

const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;
const clamp01 = (t: number): number => Math.min(1, Math.max(0, t));
const easeOut = (t: number): number => 1 - (1 - t) ** 2;
const round = (value: number): number => Math.round(value * 100) / 100;

const popScale = (ms: number): number => {
  if (ms >= POP_END_MS) return 1;
  if (ms <= POP_PEAK_MS) return lerp(POP_FROM_SCALE, POP_PEAK_SCALE, ms / POP_PEAK_MS);
  return lerp(POP_PEAK_SCALE, 1, (ms - POP_PEAK_MS) / (POP_END_MS - POP_PEAK_MS));
};

const STILL = { x: 0, rotate: 0, scaleX: 1, scaleY: 1 } as const;

const riseY = (ctx: Context, t: number): number =>
  lerp(ctx.height - ctx.size * 1.2, -ctx.size - 8, easeOut(t));

const risingPlan = (
  ctx: Context,
  durationMs: number,
  extra: (t: number) => Partial<Pose>,
): Plan => {
  const sway = ctx.between(SWAY_RANGE_PX);
  return {
    durationMs,
    left: ctx.randomLeft(),
    fadeOutFrom: 0.75,
    pose: (t) => ({
      ...STILL,
      x: sway * Math.sin(2 * Math.PI * 1.5 * t),
      y: riseY(ctx, t),
      ...extra(t),
    }),
  };
};

/** 路面を走る車。右から左へ、だんだん速くなりながら走り抜ける。 */
const drivingPlan = (
  ctx: Context,
  style: { durationMs: Range; accel: number; leanDeg: number; bumpPx: Range | null },
): Plan => {
  const bumpPx = style.bumpPx === null ? 0 : ctx.between(style.bumpPx);
  const bumps = 8;
  // 揺れても帯 (画面の高さの 70〜92%) の中に収まるよう、揺れの幅だけ内側から選ぶ。
  // y は左上の座標なので、大きい絵文字が低い画面で下に切れないよう、下限を size 分だけ上げる。
  const laneBottom = Math.min(ctx.height * 0.92 - bumpPx, ctx.height - ctx.size - bumpPx);
  const laneTop = Math.min(ctx.height * 0.7 + bumpPx, laneBottom);
  const lane = lerp(laneTop, laneBottom, ctx.between([0, 1]));
  return {
    durationMs: ctx.between(style.durationMs),
    left: 0,
    pose: (t) => ({
      ...STILL,
      x: lerp(ctx.width, -ctx.size - OFFSCREEN_MARGIN_PX, t ** style.accel),
      y: lane - bumpPx * Math.abs(Math.sin(Math.PI * bumps * t)),
      // 発進の間だけ前のめりになる。絵文字は左向きなので、反時計回りが前傾。
      rotate: style.leanDeg * (1 - clamp01(t / 0.25)),
    }),
  };
};

const crabPlan = (ctx: Context): Plan => {
  const goesRight = ctx.between([0, 1]) >= 0.5;
  const bottom = Math.min(ctx.height * 0.95, ctx.height - ctx.size);
  // 低い画面で bottom が帯の上端を下回っても、帯が逆転しないようにする。
  const top = Math.min(ctx.height * 0.88 + CRAB_HOP_PX, bottom);
  const lane = lerp(top, bottom, ctx.between([0, 1]));
  const from = goesRight ? -ctx.size : ctx.width;
  const to = goesRight ? ctx.width + OFFSCREEN_MARGIN_PX : -ctx.size - OFFSCREEN_MARGIN_PX;
  return {
    durationMs: ctx.between(CRAB_DURATION_MS),
    left: 0,
    pose: (t) => ({
      ...STILL,
      x: lerp(from, to, t) + CRAB_JITTER_PX * Math.sin(2 * Math.PI * CRAB_JITTER_CYCLES * t),
      y: lane - CRAB_HOP_PX * Math.abs(Math.sin(Math.PI * CRAB_HOP_CYCLES * t)),
      // 絵文字は左向きなので、右へ歩くときは裏返す (effects/runners.ts と同じ)。
      scaleX: goesRight ? -1 : 1,
    }),
  };
};

const rocketPlan = (ctx: Context): Plan => {
  const shakeUntil = 0.2;
  const startY = ctx.height - ctx.size * 1.2;
  return {
    durationMs: ctx.between([1600, 2000]),
    left: ctx.randomLeft(),
    pose: (t) => {
      const lift = clamp01((t - shakeUntil) / (1 - shakeUntil));
      return {
        ...STILL,
        x: t < shakeUntil ? 3 * Math.sin(2 * Math.PI * 8 * (t / shakeUntil)) : 0,
        // 初めはゆっくり、最後は一気に。
        y: lerp(startY, -ctx.size * 2, lift ** 2.5),
        // 🚀 の絵文字は右上を向いているので、真上へ向ける。
        rotate: -45,
      };
    },
  };
};

const partyPlan = (ctx: Context): Plan => {
  const peakY = ctx.height * (1 - ctx.between([0.5, 0.7]));
  const startY = ctx.height - ctx.size * 1.2;
  const launch = 0.3;
  return {
    durationMs: ctx.between([1800, 2200]),
    left: ctx.randomLeft(),
    fadeOutFrom: 0.6,
    pose: (t) => ({
      ...STILL,
      y:
        t < launch
          ? lerp(startY, peakY, easeOut(t / launch))
          : peakY + 50 * ((t - launch) / (1 - launch)),
      rotate: 360 * easeOut(clamp01(t / 0.6)),
    }),
  };
};

const wowPlan = (ctx: Context): Plan => {
  const peakY = ctx.height * (1 - ctx.between([0.4, 0.6]));
  const startY = ctx.height - ctx.size * 1.2;
  const jump = 0.25;
  return {
    durationMs: ctx.between([1800, 2200]),
    left: ctx.randomLeft(),
    fadeOutFrom: 0.55,
    pose: (t) => ({
      ...STILL,
      y: t < jump ? lerp(startY, peakY, easeOut(t / jump)) : peakY - 12 * ((t - jump) / (1 - jump)),
      // 跳ぶ間だけ縦に伸びる。
      scaleY: t < jump ? 1 + 0.3 * Math.sin((Math.PI * t) / jump) : 1,
    }),
  };
};

const PLAN_BY_REACTION: Readonly<Record<ReactionId, (ctx: Context) => Plan>> = {
  police: (ctx) =>
    drivingPlan(ctx, { durationMs: [1600, 2200], accel: 1.25, leanDeg: -6, bumpPx: [2, 3] }),
  ambulance: (ctx) =>
    drivingPlan(ctx, { durationMs: [1600, 2200], accel: 1.25, leanDeg: -6, bumpPx: [2, 3] }),
  racecar: (ctx) =>
    drivingPlan(ctx, { durationMs: [800, 1100], accel: 1.4, leanDeg: -12, bumpPx: null }),
  crab: crabPlan,
  rocket: rocketPlan,
  heart: (ctx) => {
    const beats = 2 + Math.floor(ctx.between([0, 1]) * 2);
    return risingPlan(ctx, ctx.between([2400, 2800]), (t) => {
      const beat = 1 + 0.25 * Math.sin(Math.PI * ((t * beats) % 1));
      return { scaleX: beat, scaleY: beat };
    });
  },
  laugh: (ctx) =>
    risingPlan(ctx, ctx.between([2200, 2600]), (t) => ({
      rotate: 12 * Math.sin(2 * Math.PI * 6 * t),
    })),
  clap: (ctx) =>
    risingPlan(ctx, ctx.between([2200, 2600]), (t) => {
      const squash = 0.2 * Math.sin(2 * Math.PI * 5 * t);
      return { scaleX: 1 + squash, scaleY: 1 - squash };
    }),
  party: partyPlan,
  wow: wowPlan,
  thumbsup: (ctx) =>
    risingPlan(ctx, ctx.between([2200, 2600]), (t) => ({
      // -15 度から 0 度へ戻す「うなずき」を 2 回。
      rotate: (-15 * (1 + Math.cos(4 * Math.PI * t))) / 2,
    })),
};

/** 動きを減らす設定のときの、まっすぐ浮かぶだけの動き。 */
const reducedMotion = (ctx: Context): ReactionMotion => ({
  frames: [
    { transform: `translate(0px, ${ctx.height}px)`, opacity: 0 },
    { transform: `translate(0px, ${ctx.height - 80}px)`, opacity: 0, offset: 0.1 },
    { transform: `translate(0px, ${ctx.height * 0.55}px)`, opacity: 1, offset: 0.25 },
    { transform: `translate(0px, ${ctx.height * 0.25}px)`, opacity: 1, offset: 0.6 },
    { transform: "translate(0px, -64px)", opacity: 0 },
  ],
  durationMs: REDUCED_DURATION_MS,
  easing: "ease-out",
  left: ctx.randomLeft(),
});

/** 動きの式を、等間隔の点とぽんっの要所で刻んだキーフレームにする。 */
const sampleFrames = (plan: Plan): Keyframe[] => {
  const { durationMs } = plan;
  const times = new Set<number>([POP_PEAK_MS / durationMs, POP_END_MS / durationMs]);
  for (let i = 0; i <= SAMPLE_COUNT; i += 1) times.add(i / SAMPLE_COUNT);
  return [...times]
    .sort((a, b) => a - b)
    .map((t) => {
      const ms = t * durationMs;
      const pose = plan.pose(t);
      const pop = popScale(ms);
      const fadeOut =
        plan.fadeOutFrom === undefined
          ? 1
          : 1 - clamp01((t - plan.fadeOutFrom) / (1 - plan.fadeOutFrom));
      return {
        transform: `translate(${round(pose.x)}px, ${round(pose.y)}px) rotate(${round(pose.rotate)}deg) scale(${round(pose.scaleX * pop)}, ${round(pose.scaleY * pop)})`,
        opacity: round(clamp01(ms / FADE_IN_MS) * fadeOut),
        offset: t,
      };
    });
};

/** リアクション 1 つぶんの動き (設計書 8.5)。絵文字ごとに、その絵文字らしく動かす。 */
export const reactionMotion = (input: ReactionMotionInput): ReactionMotion => {
  const { width, height } = input.screen;
  const { random, size } = input;
  const ctx: Context = {
    width,
    height,
    size,
    between: ([min, max]) => min + random() * (max - min),
    randomLeft: () => random() * Math.max(0, width - size),
  };
  if (input.reduced) return reducedMotion(ctx);
  const plan = PLAN_BY_REACTION[input.reaction](ctx);
  return {
    frames: sampleFrames(plan),
    durationMs: plan.durationMs,
    easing: "linear",
    left: plan.left,
  };
};
