// 効果音の中身。4 場面 (highTip・fever・milestone・quizRanking) は assets/ の録音 (出典は assets/CREDITS.md)、
// ほかは音を「いつ・どの高さで・どれだけ鳴らすか」の表として持つ。どちらも純粋な値なので、音を鳴らさずにテストできる。
// 鳴らすのは player.ts。

export type SoundName =
  | "highTip"
  | "barrage"
  | "fever"
  | "milestone"
  | "quizOpen"
  | "quizTick"
  | "quizTickFinal"
  | "quizReveal"
  | "quizRanking";

/**
 * 鳴らす音 1 つ。時間はすべて秒で、その音を鳴らし始める瞬間を 0 とする。
 * 音量は `attack` で 0 から `peak` まで上げ、`duration` の終わりへ向けて減衰させる (プチッという音を避ける)。
 * `noise` は白色雑音で、`freq` は低域を通す上限 (Hz)。`endFreq` は音の高さを `freq` から滑らせる先で、雑音では使わない。
 */
export type Note = Readonly<{
  source: "sine" | "triangle" | "noise";
  freq: number;
  endFreq?: number;
  start: number;
  duration: number;
  attack: number;
  peak: number;
}>;

/** assets/ の録音の名前 (拡張子を除いたファイル名)。 */
export const SAMPLE_NAMES = [
  "high-tip-register",
  "fever-crowd-cheer-win",
  "fever-hooray",
  "fever-short-crowd-cheer",
  "milestone-applause-church",
  "milestone-concert-applause",
  "quiz-ranking-buzz-roll-rimshot",
] as const;
export type SampleName = (typeof SAMPLE_NAMES)[number];

/**
 * 録音の長さ (秒)。同時に鳴る数を数える (limiter.ts) のに使うので、WAV の実際の長さ以上にする
 * (sounds.test.ts が WAV の先頭を読んで確かめる)。
 */
export const SAMPLE_DURATION_S: Readonly<Record<SampleName, number>> = {
  "high-tip-register": 1.55,
  "fever-crowd-cheer-win": 2,
  "fever-hooray": 2.35,
  "fever-short-crowd-cheer": 2.5,
  "milestone-applause-church": 2,
  "milestone-concert-applause": 2.2,
  "quiz-ranking-buzz-roll-rimshot": 2,
};

/** 効果音 1 つ。合成の音符の列か、録音 (鳴らすたびに変種から 1 つを等しい確率で選ぶ)。 */
export type Sound =
  | Readonly<{ kind: "notes"; notes: readonly Note[] }>
  | Readonly<{ kind: "samples"; variants: readonly SampleName[]; gain: number }>;

/** 1 音の音量の上限。重なっても割れないよう、鳴らす側でも圧縮する。 */
export const NOTE_PEAK_CAP = 0.6;
/** 1 つの効果音の長さの上限 (秒)。短く保つ。 */
export const MAX_SOUND_SECONDS = 2;

// 長調のドレミの高さ (Hz)。
const E5 = 659.25;
const G5 = 783.99;
const A5 = 880;
const B5 = 987.77;
const C6 = 1046.5;
const E6 = 1318.51;

const tone = (
  source: "sine" | "triangle",
  freq: number,
  start: number,
  duration: number,
  peak: number,
  attack = 0.012,
): Note => ({ source, freq, start, duration, attack, peak });

const thump = (start: number, peak: number, duration = 0.16): Note => ({
  source: "sine",
  freq: 130,
  endFreq: 55,
  start,
  duration,
  attack: 0.004,
  peak,
});

const rattle = (start: number, peak: number, duration = 0.07): Note => ({
  source: "noise",
  freq: 1400,
  start,
  duration,
  attack: 0.004,
  peak,
});

const range = (count: number): readonly number[] => Array.from({ length: count }, (_, i) => i);

const BARRAGE: readonly Note[] = [
  // 次第に間隔が詰まって強くなるドラムロールと、最後の一打。
  ...range(8).flatMap((i) => {
    const start = 0.5 * (i / 8) ** 0.75;
    return [thump(start, 0.22 + 0.03 * i), rattle(start, 0.1 + 0.015 * i)];
  }),
  thump(0.58, 0.55, 0.32),
  rattle(0.58, 0.2, 0.2),
];

const QUIZ_OPEN: readonly Note[] = [
  // 音が上がったまま終わる (問いかけの形)。
  tone("triangle", E5, 0, 0.14, 0.3),
  tone("triangle", A5, 0.15, 0.14, 0.3),
  tone("triangle", B5, 0.3, 0.4, 0.3),
  tone("sine", B5 * 2, 0.3, 0.3, 0.06),
];

// 短い 1 kHz の正弦波は、音量を 0.2 にすると実機で最大 0.05 ほどにしかならず聞こえなかった。
// 音符の音量は上限 (0.6) まで上げ、立ち上がりも既定 (約 12 ミリ秒) に戻して 0.18 ほどにしている
// (立ち上がりを 3 ミリ秒にすると 0.13、音量を下げるとさらに下がる。圧縮器が短い音ほど効きにくいため)。
const QUIZ_TICK: readonly Note[] = [tone("sine", 1000, 0, 0.09, 0.6)];
// 最後の 1 つだけ、少し高くて長い。
const QUIZ_TICK_FINAL: readonly Note[] = [tone("sine", 1320, 0, 0.1, 0.6)];

const QUIZ_REVEAL: readonly Note[] = [
  tone("triangle", G5, 0, 0.2, 0.3),
  tone("sine", C6, 0.14, 0.8, 0.28),
  tone("sine", E6, 0.14, 0.8, 0.18),
  tone("sine", C6 * 2, 0.14, 0.4, 0.06),
];

// 録音は、同じ頂点 (-3 dBFS) でも密で、合成の音より大きく聞こえる。マスターを通した実効値 (RMS) が
// 合成の音 (0.024〜0.055) の範囲に入るよう、録音ごとに下げる。拍手と歓声は特に密。
// 頂点は 1 のとき 0.25 で、合成の音 (0.25〜0.41) の下限なので、小さい録音は上げられない。
const HIGH_TIP_GAIN = 1;
const FEVER_GAIN = 0.8;
const MILESTONE_GAIN = 1;
const QUIZ_RANKING_GAIN = 1;

const SOUNDS: Readonly<Record<SoundName, Sound>> = {
  highTip: { kind: "samples", variants: ["high-tip-register"], gain: HIGH_TIP_GAIN },
  barrage: { kind: "notes", notes: BARRAGE },
  fever: {
    kind: "samples",
    variants: ["fever-crowd-cheer-win", "fever-hooray", "fever-short-crowd-cheer"],
    gain: FEVER_GAIN,
  },
  milestone: {
    kind: "samples",
    variants: ["milestone-applause-church", "milestone-concert-applause"],
    gain: MILESTONE_GAIN,
  },
  quizOpen: { kind: "notes", notes: QUIZ_OPEN },
  quizTick: { kind: "notes", notes: QUIZ_TICK },
  quizTickFinal: { kind: "notes", notes: QUIZ_TICK_FINAL },
  quizReveal: { kind: "notes", notes: QUIZ_REVEAL },
  quizRanking: {
    kind: "samples",
    variants: ["quiz-ranking-buzz-roll-rimshot"],
    gain: QUIZ_RANKING_GAIN,
  },
};

export const SOUND_NAMES = Object.keys(SOUNDS) as readonly SoundName[];

export const getSound = (name: SoundName): Sound => SOUNDS[name];

/** `random` (0 以上 1 未満) で変種を等しい確率で選ぶ。直前と同じものも選ぶ。 */
export const pickSample = (variants: readonly SampleName[], random: () => number): SampleName => {
  const index = Math.min(Math.floor(random() * variants.length), variants.length - 1);
  return variants[index] as SampleName;
};

/** 効果音が鳴り終わるまでの時間 (ミリ秒)。録音は、いちばん長い変種で数える。 */
export const soundDurationMs = (name: SoundName): number => {
  const sound = SOUNDS[name];
  if (sound.kind === "samples") {
    return Math.max(...sound.variants.map((variant) => SAMPLE_DURATION_S[variant])) * 1000;
  }
  return Math.max(...sound.notes.map((note) => note.start + note.duration)) * 1000;
};
