import { HIGH_SUPERCHAT_MIN_AMOUNT, SUPERCHAT_CONFETTI_MIN_AMOUNT } from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import {
  MAX_SOUND_SECONDS,
  NOTE_PEAK_CAP,
  SOUND_NAMES,
  soundDurationMs,
  soundNotes,
  tipSoundName,
  type Note,
  type SoundName,
} from "./sounds";

const byStart = (a: Note, b: Note): number => a.start - b.start;
const ascending = (a: number, b: number): number => a - b;

const tones = (name: SoundName): readonly Note[] =>
  soundNotes(name)
    .filter((note) => note.source !== "noise")
    .slice()
    .sort(byStart);

describe("すべての効果音", () => {
  it.each(SOUND_NAMES)("%s は空でなく、値が有限で、上限を守る", (name) => {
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
  it("highTip は 4 音が上がっていく", () => {
    const main = tones("highTip").filter((note) => note.source === "triangle");
    expect(main).toHaveLength(4);
    expect(main.map((note) => note.freq)).toEqual(
      main
        .map((note) => note.freq)
        .slice()
        .sort(ascending),
    );
  });

  it("highTipBig は highTip を含み、さらに高い音を足して長い", () => {
    const small = soundNotes("highTip");
    const big = soundNotes("highTipBig");
    expect(big.slice(0, small.length)).toEqual(small);
    const top = (notes: readonly Note[]): number =>
      Math.max(...notes.filter((note) => note.source === "triangle").map((note) => note.freq));
    expect(top(big)).toBeGreaterThan(top(small));
    expect(soundDurationMs("highTipBig")).toBeGreaterThan(soundDurationMs("highTip"));
  });

  it("fever は音が上がっていき、下から上へ滑る音を含む", () => {
    const arpeggio = tones("fever").filter((note) => note.source === "triangle");
    const freqs = arpeggio.map((note) => note.freq);
    expect(freqs).toEqual(freqs.slice().sort(ascending));
    expect(soundNotes("fever").some((n) => n.endFreq !== undefined && n.endFreq > n.freq)).toBe(
      true,
    );
  });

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

  it("quizRanking は小さい音から始まって、最後に一打で終わる", () => {
    const notes = soundNotes("quizRanking");
    const hit = notes.filter((note) => note.start >= 1);
    expect(hit.length).toBeGreaterThan(0);
    const rattles = notes.filter((note) => note.source === "noise" && note.start < 1);
    expect(rattles.length).toBeGreaterThanOrEqual(8);
    expect(rattles[0]?.peak).toBeLessThan(rattles.at(-1)?.peak ?? 0);
  });

  it("秒読みの最後の 1 つは、通常の 1 つより高い", () => {
    const normal = soundNotes("quizTick")[0];
    const final = soundNotes("quizTickFinal")[0];
    expect(final?.freq).toBeGreaterThan(normal?.freq ?? Infinity);
  });

  // 実機の player で offline 描画した最大の振幅は、tick 0.18 / final 0.18 (highTip は 0.28 ほど)。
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

describe("tipSoundName", () => {
  it("しきい値の金額で鳴らし分ける", () => {
    expect(tipSoundName(HIGH_SUPERCHAT_MIN_AMOUNT - 1)).toBeNull();
    expect(tipSoundName(HIGH_SUPERCHAT_MIN_AMOUNT)).toBe("highTip");
    expect(tipSoundName(SUPERCHAT_CONFETTI_MIN_AMOUNT - 1)).toBe("highTip");
    expect(tipSoundName(SUPERCHAT_CONFETTI_MIN_AMOUNT)).toBe("highTipBig");
  });
});
