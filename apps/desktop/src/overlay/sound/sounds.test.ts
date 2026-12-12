import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  getSound,
  MAX_SOUND_SECONDS,
  NOTE_PEAK_CAP,
  pickSample,
  SAMPLE_DURATION_S,
  SAMPLE_NAMES,
  SOUND_NAMES,
  soundDurationMs,
  type Note,
  type SoundName,
} from "./sounds";

const byStart = (a: Note, b: Note): number => a.start - b.start;
const ascending = (a: number, b: number): number => a - b;

const soundNotes = (name: SoundName): readonly Note[] => {
  const sound = getSound(name);
  if (sound.kind !== "notes") throw new Error(`${name} is not a synthesized sound`);
  return sound.notes;
};

const tones = (name: SoundName): readonly Note[] =>
  soundNotes(name)
    .filter((note) => note.source !== "noise")
    .slice()
    .sort(byStart);

const SAMPLED: readonly SoundName[] = ["highTip", "fever", "milestone", "quizRanking"];
const SYNTHESIZED = SOUND_NAMES.filter((name) => !SAMPLED.includes(name));

describe("すべての効果音", () => {
  it("録音で鳴らすのは 4 場面だけで、ほかは合成のまま", () => {
    expect(SOUND_NAMES.filter((name) => getSound(name).kind === "samples")).toEqual(SAMPLED);
    expect(SOUND_NAMES.filter((name) => getSound(name).kind === "notes")).toEqual(SYNTHESIZED);
  });

  it.each(SAMPLED)("%s は録音で、変種が 1 つ以上あり、音量は 0 より大きく 1 以下", (name) => {
    const sound = getSound(name);
    if (sound.kind !== "samples") throw new Error("not samples");
    expect(sound.variants.length).toBeGreaterThanOrEqual(1);
    for (const variant of sound.variants) expect(SAMPLE_NAMES).toContain(variant);
    expect(sound.gain).toBeGreaterThan(0);
    expect(sound.gain).toBeLessThanOrEqual(1);
  });

  it("録音の変種は、fever が 3 つ、milestone が 2 つ、highTip と quizRanking が 1 つ", () => {
    const count = (name: SoundName): number => {
      const sound = getSound(name);
      return sound.kind === "samples" ? sound.variants.length : 0;
    };
    expect(SAMPLED.map(count)).toEqual([1, 3, 2, 1]);
  });

  it("録音は使われていないものを持たない", () => {
    const used = SAMPLED.flatMap((name) => {
      const sound = getSound(name);
      return sound.kind === "samples" ? sound.variants : [];
    });
    expect(new Set(used)).toEqual(new Set(SAMPLE_NAMES));
    expect(used).toHaveLength(SAMPLE_NAMES.length);
  });

  it.each(SYNTHESIZED)("%s は空でなく、値が有限で、上限を守る", (name) => {
    const notes = soundNotes(name);
    expect(notes.length).toBeGreaterThan(0);
    for (const note of notes) {
      for (const value of [note.freq, note.start, note.duration, note.attack, note.peak]) {
        expect(Number.isFinite(value)).toBe(true);
      }
      if (note.endFreq !== undefined) expect(note.endFreq).toBeGreaterThan(0);
      expect(note.freq).toBeGreaterThan(0);
      expect(note.start).toBeGreaterThanOrEqual(0);
      expect(note.duration).toBeGreaterThan(0);
      expect(note.attack).toBeGreaterThan(0);
      expect(note.attack).toBeLessThan(note.duration);
      expect(note.peak).toBeGreaterThan(0);
      expect(note.peak).toBeLessThanOrEqual(NOTE_PEAK_CAP);
    }
    expect(soundDurationMs(name)).toBeLessThanOrEqual(MAX_SOUND_SECONDS * 1000);
  });
});

describe("音の形", () => {
  it("quizOpen は上がったまま終わる", () => {
    const freqs = tones("quizOpen")
      .filter((note) => note.source === "triangle")
      .map((note) => note.freq);
    expect(freqs).toEqual(freqs.slice().sort(ascending));
  });

  it("barrage の太鼓は最後の一打がいちばん強く、間隔が詰まっていく", () => {
    const thumps = soundNotes("barrage")
      .filter((note) => note.source === "sine")
      .slice()
      .sort(byStart);
    const last = thumps.at(-1);
    expect(last?.peak).toBe(Math.max(...thumps.map((note) => note.peak)));
    const gaps = thumps.slice(1).map((note, i) => note.start - (thumps[i]?.start ?? 0));
    // 最後の一打の前までは、間隔が縮む。
    const roll = gaps.slice(0, -1);
    expect(roll.every((gap, i) => i === 0 || gap <= (roll[i - 1] ?? 0))).toBe(true);
  });

  it("秒読みの最後の 1 つは、通常の 1 つより高い", () => {
    const normal = soundNotes("quizTick")[0];
    const final = soundNotes("quizTickFinal")[0];
    expect(final?.freq).toBeGreaterThan(normal?.freq ?? Infinity);
  });

  // 実機の player で offline 描画した最大の振幅は、tick 0.18 / final 0.18 。
  // 1 kHz の短い音は包絡で大半を失うので、音符の音量は上限近くにして、立ち上がりを遅めにしてある。
  it("秒読みは 1 音で 80〜100 ミリ秒で、聞こえる大きさ (音符の音量は上限の 8 割以上) にする", () => {
    for (const name of ["quizTick", "quizTickFinal"] as const) {
      const notes = soundNotes(name);
      expect(notes).toHaveLength(1);
      const note = notes[0];
      expect(note?.duration).toBeGreaterThanOrEqual(0.08);
      expect(note?.duration).toBeLessThanOrEqual(0.1);
      expect(note?.peak).toBeGreaterThanOrEqual(NOTE_PEAK_CAP * 0.8);
      expect(note?.attack).toBeGreaterThanOrEqual(0.01);
    }
  });

  it("quizReveal は上の音で終わる", () => {
    const sorted = tones("quizReveal");
    expect(sorted[0]?.freq).toBeLessThan(sorted.at(-1)?.freq ?? 0);
  });
});

describe("pickSample", () => {
  const variants = ["fever-crowd-cheer-win", "fever-hooray", "fever-short-crowd-cheer"] as const;

  it("注入された乱数で一様に選び、すべての変種に届く", () => {
    const picked = [0, 0.34, 0.67].map((value) => pickSample(variants, () => value));
    expect(picked).toEqual(variants);
  });

  it("乱数が 1 に届いても範囲を超えない", () => {
    expect(pickSample(variants, () => 1)).toBe("fever-short-crowd-cheer");
  });

  it("変種が 1 つなら、乱数に関わらずそれを返す", () => {
    expect(pickSample(["high-tip-register"], () => 0.9)).toBe("high-tip-register");
  });
});

describe("録音の長さ", () => {
  // WAV の先頭 (RIFF のチャンク) を読み、形式と実際の長さを返す。
  const readWav = (name: string) => {
    const bytes = readFileSync(new URL(`./assets/${name}.wav`, import.meta.url));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 12;
    let format = { channels: 0, sampleRate: 0, bits: 0 };
    while (offset + 8 <= bytes.byteLength) {
      const id = bytes.toString("ascii", offset, offset + 4);
      const size = view.getUint32(offset + 4, true);
      if (id === "fmt ") {
        format = {
          channels: view.getUint16(offset + 10, true),
          sampleRate: view.getUint32(offset + 12, true),
          bits: view.getUint16(offset + 22, true),
        };
      } else if (id === "data") {
        const seconds = size / (format.sampleRate * format.channels * (format.bits / 8));
        return { ...format, seconds };
      }
      offset += 8 + size + (size % 2);
    }
    throw new Error(`${name}.wav has no data chunk`);
  };

  it.each(SAMPLE_NAMES)("%s は mono・44.1 kHz・16 bit で、宣言した長さを超えない", (name) => {
    const wav = readWav(name);
    expect(wav).toMatchObject({ channels: 1, sampleRate: 44100, bits: 16 });
    // 宣言した長さは、同時に鳴る数を数える (limiter) のに使う。短すぎると、鳴っているのに数えない。
    expect(SAMPLE_DURATION_S[name]).toBeGreaterThanOrEqual(wav.seconds - 0.001);
    expect(SAMPLE_DURATION_S[name] - wav.seconds).toBeLessThan(0.05);
  });

  it("録音の効果音の長さは、いちばん長い変種で数える", () => {
    expect(soundDurationMs("fever")).toBe(SAMPLE_DURATION_S["fever-short-crowd-cheer"] * 1000);
    expect(soundDurationMs("highTip")).toBe(SAMPLE_DURATION_S["high-tip-register"] * 1000);
  });
});
