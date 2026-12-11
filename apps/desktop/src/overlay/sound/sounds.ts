import { HIGH_SUPERCHAT_MIN_AMOUNT, SUPERCHAT_CONFETTI_MIN_AMOUNT } from "@gayagaya/shared";

// 効果音の中身。音声ファイルは持たず、音を「いつ・どの高さで・どれだけ鳴らすか」の表として持つ。
// 表は純粋な関数が返すので、音を鳴らさずにテストできる。鳴らすのは player.ts。

export type SoundName =
  | "highTip"
  | "highTipBig"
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

/** 1 音の音量の上限。重なっても割れないよう、鳴らす側でも圧縮する。 */
export const NOTE_PEAK_CAP = 0.6;
/** 1 つの効果音の長さの上限 (秒)。短く保つ。 */
export const MAX_SOUND_SECONDS = 2;

// 長調のドレミの高さ (Hz)。
const C5 = 523.25;
const E5 = 659.25;
const G5 = 783.99;
const A5 = 880;
const B5 = 987.77;
const C6 = 1046.5;
const E6 = 1318.51;
const G6 = 1567.98;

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

const HIGH_TIP: readonly Note[] = [
  ...[C5, E5, G5, C6].map((freq, i) => tone("triangle", freq, i * 0.07, 0.28, 0.3)),
  tone("sine", C6 * 2, 0.21, 0.4, 0.1),
];

const HIGH_TIP_BIG: readonly Note[] = [
  ...HIGH_TIP,
  // 大きい額は、最後にもう一段高く駆け上がって伸ばす。
  tone("triangle", E6, 0.32, 0.3, 0.28),
  tone("triangle", G6, 0.4, 0.55, 0.28),
  tone("sine", C6, 0.4, 0.55, 0.18),
];

const BARRAGE: readonly Note[] = [
  // 次第に間隔が詰まって強くなるドラムロールと、最後の一打。
  ...range(8).flatMap((i) => {
    const start = 0.5 * (i / 8) ** 0.75;
    return [thump(start, 0.22 + 0.03 * i), rattle(start, 0.1 + 0.015 * i)];
  }),
  thump(0.58, 0.55, 0.32),
  rattle(0.58, 0.2, 0.2),
];

const FEVER: readonly Note[] = [
  { source: "sine", freq: 300, endFreq: 1500, start: 0, duration: 0.5, attack: 0.05, peak: 0.16 },
  ...[C5, E5, G5, C6, E6, G6].map((freq, i) => tone("triangle", freq, i * 0.07, 0.22, 0.26)),
  tone("sine", C6, 0.45, 0.5, 0.2),
  tone("sine", G6, 0.45, 0.5, 0.14),
];

const MILESTONE: readonly Note[] = [
  // 鈴のように、基音に 2 倍の音を薄く重ねて、ゆっくり消える。
  ...[
    { freq: G5, start: 0 },
    { freq: C6, start: 0.12 },
    { freq: E6, start: 0.24 },
  ].flatMap(({ freq, start }) => [
    tone("sine", freq, start, 0.75, 0.3, 0.006),
    tone("sine", freq * 2, start, 0.4, 0.07, 0.006),
  ]),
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

const QUIZ_RANKING: readonly Note[] = [
  // 弱く始まって強くなる小太鼓のロールと、最後の一打。
  ...range(10).map((i) => rattle(0.09 * i, 0.08 + 0.02 * i, 0.08)),
  thump(0.9, 0.2, 0.2),
  thump(1.0, 0.55, 0.4),
  rattle(1.0, 0.22, 0.25),
  tone("sine", C5, 1.0, 0.5, 0.18),
  tone("sine", G5, 1.0, 0.5, 0.14),
];

const SOUNDS: Readonly<Record<SoundName, readonly Note[]>> = {
  highTip: HIGH_TIP,
  highTipBig: HIGH_TIP_BIG,
  barrage: BARRAGE,
  fever: FEVER,
  milestone: MILESTONE,
  quizOpen: QUIZ_OPEN,
  quizTick: QUIZ_TICK,
  quizTickFinal: QUIZ_TICK_FINAL,
  quizReveal: QUIZ_REVEAL,
  quizRanking: QUIZ_RANKING,
};

export const SOUND_NAMES = Object.keys(SOUNDS) as readonly SoundName[];

export const soundNotes = (name: SoundName): readonly Note[] => SOUNDS[name];

/** 効果音が鳴り終わるまでの時間 (ミリ秒)。 */
export const soundDurationMs = (name: SoundName): number =>
  Math.max(...SOUNDS[name].map((note) => note.start + note.duration)) * 1000;

/** 高額スパチャの金額に合う効果音。 */
export const tipSoundName = (amount: number): "highTip" | "highTipBig" | null => {
  if (amount >= SUPERCHAT_CONFETTI_MIN_AMOUNT) return "highTipBig";
  return amount >= HIGH_SUPERCHAT_MIN_AMOUNT ? "highTip" : null;
};
