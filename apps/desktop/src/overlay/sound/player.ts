import { dataUrlToArrayBuffer } from "./dataUrl";
import { SAMPLE_DATA_URLS } from "./samples";
import { pickSample, SAMPLE_NAMES, type Note, type SampleName, type Sound } from "./sounds";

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
  /** 音を予約して鳴らす。壊れても例外は投げない。録音がまだ復号できていなければ、何も鳴らさない。 */
  play: (sound: Sound) => void;
  /** `false` にすると、音量を短く下げてから、鳴っている音をすべて止める。`true` で戻す。 */
  setAudible: (audible: boolean) => void;
  /** 録音の復号を先に始める。復号は非同期で、最初に鳴らす時点で始めると、その 1 回が鳴らない。 */
  prepare: () => void;
}>;

type Voice = Readonly<{ stop: () => void }>;

type Graph = Readonly<{
  ctx: AudioContext;
  master: GainNode;
  noise: AudioBuffer;
  /** 復号できた録音。復号は非同期なので、最初のうちは空で、あとから埋まる。 */
  samples: Map<SampleName, AudioBuffer>;
}>;

export type SoundPlayerOptions = Readonly<{
  /** 録音の data URL。 */
  sampleData?: Readonly<Record<SampleName, string>>;
  /** 録音の変種を選ぶ乱数 (0 以上 1 未満)。 */
  random?: () => number;
}>;

export const createSoundPlayer = (
  createContext: () => AudioContext = () => new AudioContext(),
  warn: (message: string, error?: unknown) => void = (message, error) =>
    console.warn(message, error),
  { sampleData = SAMPLE_DATA_URLS, random = Math.random }: SoundPlayerOptions = {},
): SoundPlayer => {
  let graph: Graph | undefined;
  let audible = true;
  let warned = false;
  const voices = new Set<Voice>();
  let stopTimer: ReturnType<typeof setTimeout> | undefined;

  const warnOnce = (error?: unknown, reason = "the audio context could not start"): void => {
    if (warned) return;
    warned = true;
    warn(`Sound effects are unavailable: ${reason}.`, error);
  };

  // AudioContext は prepare か最初の再生まで作らない (消音のままの窓で音声の経路を開かない)。
  const ensureGraph = (): Graph => {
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
    const created: Graph = { ctx, master, noise, samples: new Map() };
    graph = created;
    decodeSamples(created);
    return created;
  };

  // 録音は最初の 1 回を待たせないよう、context を作った時点で全部の復号を始める。
  // 間に合わなかった回と、復号に失敗した録音は鳴らさない (合成の音で代わりはしない)。
  const decodeSamples = ({ ctx, samples }: Graph): void => {
    for (const name of SAMPLE_NAMES) {
      void (async () => {
        try {
          samples.set(name, await ctx.decodeAudioData(dataUrlToArrayBuffer(sampleData[name])));
        } catch (error) {
          warnOnce(error, `the sound "${name}" could not be decoded`);
        }
      })();
    }
  };

  // 始まった音源を、止める対象として登録する。始まらなかった音は終わりも来ないので、登録せず、つないだ分だけ外す。
  const launch = (source: AudioScheduledSourceNode, envelope: AudioNode, start: number): void => {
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
      source.disconnect();
      envelope.disconnect();
      throw error;
    }
    voices.add(voice);
  };

  const scheduleNote = (g: Graph, note: Note, origin: number): void => {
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
    launch(source, envelope, start);
    source.stop(end + 0.02);
  };

  const scheduleSample = (g: Graph, name: SampleName, gain: number, origin: number): void => {
    const buffer = g.samples.get(name);
    if (!buffer) return;
    const level = g.ctx.createGain();
    level.gain.value = gain;
    level.connect(g.master);
    const source = g.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(level);
    launch(source, level, origin);
  };

  const play: SoundPlayer["play"] = (sound) => {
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
      if (sound.kind === "notes") {
        for (const note of sound.notes) scheduleNote(g, note, origin);
      } else {
        scheduleSample(g, pickSample(sound.variants, random), sound.gain, origin);
      }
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

  const prepare: SoundPlayer["prepare"] = () => {
    try {
      ensureGraph();
    } catch (error) {
      warnOnce(error);
    }
  };

  return { play, setAudible, prepare };
};
