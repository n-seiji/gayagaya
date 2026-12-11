import type { Note } from "./sounds";

/** 全体の音量。小さめにして、重なっても部屋で大きすぎないようにする。 */
export const MASTER_LEVEL = 0.35;
// 重なったときに割れないよう、全体を圧縮する。
const COMPRESSOR = { threshold: -18, knee: 12, ratio: 8, attack: 0.003, release: 0.15 } as const;
/** 消音のとき、音量を 0 へ寄せる速さ (秒。指数的に近づく時定数)。 */
const FADE_TIME_CONSTANT_S = 0.03;
/** 消音を始めてから、鳴っている音を止めるまでの時間 (ミリ秒)。この間に音量は十分に下がる。 */
const STOP_AFTER_FADE_MS = 150;
/** 減衰の終わりの音量。指数の減衰は 0 に届かないので、ごく小さい値まで下げて止める。 */
const SILENCE = 0.0001;
const NOISE_SECONDS = 1;
/** 鳴らし始めを、今より少し先にする (秒)。予約が間に合わず音が欠けるのを避ける。 */
const START_LEAD_S = 0.01;

export type SoundPlayer = Readonly<{
  /** 音を予約して鳴らす。壊れても例外は投げない。 */
  play: (notes: readonly Note[]) => void;
  /** `false` にすると、音量を短く下げてから、鳴っている音をすべて止める。`true` で戻す。 */
  setAudible: (audible: boolean) => void;
}>;

type Voice = Readonly<{ stop: () => void }>;

export const createSoundPlayer = (
  createContext: () => AudioContext = () => new AudioContext(),
  warn: (message: string, error?: unknown) => void = (message, error) =>
    console.warn(message, error),
): SoundPlayer => {
  let graph: { ctx: AudioContext; master: GainNode; noise: AudioBuffer } | undefined;
  let audible = true;
  let warned = false;
  const voices = new Set<Voice>();
  let stopTimer: ReturnType<typeof setTimeout> | undefined;

  const warnOnce = (error?: unknown): void => {
    if (warned) return;
    warned = true;
    warn("Sound effects are unavailable: the audio context could not start.", error);
  };

  // AudioContext は最初に鳴らすときまで作らない (鳴らさない人の窓で音声の経路を開かない)。
  const ensureGraph = (): NonNullable<typeof graph> => {
    if (graph) return graph;
    const ctx = createContext();
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = COMPRESSOR.threshold;
    compressor.knee.value = COMPRESSOR.knee;
    compressor.ratio.value = COMPRESSOR.ratio;
    compressor.attack.value = COMPRESSOR.attack;
    compressor.release.value = COMPRESSOR.release;
    const master = ctx.createGain();
    master.gain.value = MASTER_LEVEL;
    master.connect(compressor);
    compressor.connect(ctx.destination);
    const noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * NOISE_SECONDS), ctx.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
    graph = { ctx, master, noise };
    return graph;
  };

  const scheduleNote = (g: NonNullable<typeof graph>, note: Note, origin: number): void => {
    const { ctx, master } = g;
    const start = origin + note.start;
    const end = start + note.duration;
    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(SILENCE, start);
    envelope.gain.exponentialRampToValueAtTime(note.peak, start + note.attack);
    envelope.gain.exponentialRampToValueAtTime(SILENCE, end);
    envelope.connect(master);

    let source: AudioScheduledSourceNode;
    if (note.source === "noise") {
      const noise = ctx.createBufferSource();
      noise.buffer = g.noise;
      noise.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(note.freq, start);
      noise.connect(filter);
      filter.connect(envelope);
      source = noise;
    } else {
      const osc = ctx.createOscillator();
      osc.type = note.source;
      osc.frequency.setValueAtTime(note.freq, start);
      if (note.endFreq !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(note.endFreq, end);
      }
      osc.connect(envelope);
      source = osc;
    }
    const voice: Voice = {
      stop: () => {
        try {
          source.stop();
        } catch {
          // まだ始まっていない・すでに止まっている音を止めようとしただけ。
        }
      },
    };
    source.onended = () => {
      voices.delete(voice);
      source.disconnect();
      envelope.disconnect();
    };
    try {
      source.start(start);
    } catch (error) {
      // 始まらなかった音は終わりも来ないので、登録せず、つないだ分だけ外す。
      source.disconnect();
      envelope.disconnect();
      throw error;
    }
    voices.add(voice);
    source.stop(end + 0.02);
  };

  const play: SoundPlayer["play"] = (notes) => {
    if (!audible) return;
    try {
      const g = ensureGraph();
      if (g.ctx.state !== "running") {
        // 窓は一度もクリックされないので、ユーザー操作なしで始められるかは autoplayPolicy 次第。
        // 始められなければ音は出ないが、オーバーレイの表示は止めない。
        // 止まっている間は予約しない: 時計が進まず音が終わらないまま溜まり、動き出したときに古い音が一斉に鳴る。
        g.ctx.resume().then(
          () => {
            if (g.ctx.state !== "running") warnOnce();
          },
          (error: unknown) => warnOnce(error),
        );
        return;
      }
      const origin = g.ctx.currentTime + START_LEAD_S;
      for (const note of notes) scheduleNote(g, note, origin);
    } catch (error) {
      warnOnce(error);
    }
  };

  const setAudible: SoundPlayer["setAudible"] = (next) => {
    if (next === audible) return;
    audible = next;
    clearTimeout(stopTimer);
    if (!graph) return;
    const { ctx, master } = graph;
    try {
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(next ? MASTER_LEVEL : 0, ctx.currentTime, FADE_TIME_CONSTANT_S);
    } catch (error) {
      // オーバーレイのイベント処理へ例外を戻さない。止める処理は、音量が下がらなくても続ける。
      warnOnce(error);
    }
    if (next) return;
    stopTimer = setTimeout(() => {
      for (const voice of [...voices]) voice.stop();
    }, STOP_AFTER_FADE_MS);
  };

  return { play, setAudible };
};
