import {
  BARRAGE_WALL_COOLDOWN_MS,
  HEAT_WINDOW_MS,
  SUPERCHAT_TOTAL_MILESTONE_DISPLAY_MS,
} from "@gayagaya/shared";
import { soundDurationMs, type SoundName } from "./sounds";

// 効果音が騒音にならないための間引き。参加者の操作 (スパチャの連投など) で
// 音を鳴らし続けさせられないよう、種類ごとの最小の間隔と、同時に鳴る数の上限を決める。
// 間引かれた分は溜めず、そのまま捨てる (遅れて鳴ると、画面の出来事と合わなくなる)。

type RateGroup =
  | "tip"
  | "barrage"
  | "fever"
  | "milestone"
  | "quizOpen"
  | "quizReveal"
  | "quizRanking"
  | "tick";

const RATE_GROUP: Readonly<Record<SoundName, RateGroup>> = {
  highTip: "tip",
  highTipBig: "tip",
  barrage: "barrage",
  fever: "fever",
  milestone: "milestone",
  quizOpen: "quizOpen",
  quizReveal: "quizReveal",
  quizRanking: "quizRanking",
  quizTick: "tick",
  quizTickFinal: "tick",
};

/** グループごとの、次の音を鳴らせるまでの最小の間隔 (ミリ秒)。 */
export const MIN_GAP_MS: Readonly<Record<RateGroup, number>> = {
  // スパチャは続けて届く。上部の表示は 1 件ずつだが、金額の大小で鳴らし分けるので同じ枠で数える。
  tip: 1500,
  // 画面の弾幕は同じ文面で 20 秒空ける。文面が違えば続けて出るが、音は 20 秒に 1 回にとどめる。
  barrage: BARRAGE_WALL_COOLDOWN_MS,
  // FEVER は勢いが落ちてから入り直すので、得点を数える窓 (10 秒) ぶん空ける。
  fever: HEAT_WINDOW_MS,
  milestone: SUPERCHAT_TOTAL_MILESTONE_DISPLAY_MS,
  // クイズの 3 つはホストの操作だけで起き、1 回の操作で状態の変化は 1 回。違う音は続けて鳴らす
  // (1 つの枠にすると、出題の 1.5 秒後に閉じたとき、発表の音が捨てられる)。同じ音の間隔は、状態が二重に届いたときの保険。
  quizOpen: 3000,
  quizReveal: 3000,
  quizRanking: 3000,
  // 秒読みは 1 秒おき。重複して呼ばれても 1 秒に 1 つを超えない。
  tick: 500,
};

/** 同時に鳴らしてよい効果音の数。 */
export const MAX_OVERLAPPING_SOUNDS = 3;

export type LimiterState = Readonly<{
  lastPlayedAt: Readonly<Partial<Record<RateGroup, number>>>;
  /** 鳴っている効果音が鳴り終わる時刻 (ミリ秒)。 */
  endsAt: readonly number[];
}>;

export const createLimiterState = (): LimiterState => ({ lastPlayedAt: {}, endsAt: [] });

export type LimiterDecision = Readonly<{ play: boolean; state: LimiterState }>;

/**
 * `name` を `now` に鳴らしてよいか決める。鳴らすなら更新した状態を、捨てるなら元の状態を返す。
 * 時計が戻った (前に鳴らした時刻より `now` が小さい) ときは、間隔が過ぎたものとして扱う。
 */
export const decideSound = (state: LimiterState, name: SoundName, now: number): LimiterDecision => {
  if (!Number.isFinite(now)) return { play: false, state };
  const group = RATE_GROUP[name];
  const last = state.lastPlayedAt[group];
  if (last !== undefined && now >= last && now - last < MIN_GAP_MS[group]) {
    return { play: false, state };
  }
  const active = state.endsAt.filter((endsAt) => endsAt > now);
  if (active.length >= MAX_OVERLAPPING_SOUNDS) return { play: false, state };
  return {
    play: true,
    state: {
      lastPlayedAt: { ...state.lastPlayedAt, [group]: now },
      endsAt: [...active, now + soundDurationMs(name)],
    },
  };
};
