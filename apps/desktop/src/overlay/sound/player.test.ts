import { describe, expect, it, vi } from "vitest";
import { createSoundPlayer } from "./player";
import { getSound, SAMPLE_NAMES, type SampleName, type Sound } from "./sounds";

const OPEN = getSound("quizOpen");
const TICK = getSound("quizTick");
const notesLength = (sound: Sound): number => (sound.kind === "notes" ? sound.notes.length : -1);

/** 録音の data URL の代わり。中身は名前の base64 で、偽の decodeAudioData が名前に戻す。 */
const SAMPLE_DATA = Object.fromEntries(
  SAMPLE_NAMES.map((name) => [name, `data:audio/wav;base64,${btoa(name)}`]),
) as Record<SampleName, string>;

type FakeBuffer = { name?: string };
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

// Web Audio の最小の偽物。音は出ず、作った部品と呼び出しだけを記録する。
const fakeAudio = (
  options: {
    state?: string;
    resume?: () => Promise<void>;
    startThrows?: boolean;
    cancelThrows?: boolean;
    decode?: (data: ArrayBuffer) => Promise<FakeBuffer>;
  } = {},
) => {
  const sources: {
    stop: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    buffer?: FakeBuffer | null;
  }[] = [];
  const gains: { gain: { value: number } }[] = [];
  const param = () => ({
    value: 0,
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(() => {
      if (options.cancelThrows) throw new Error("cancel failed");
    }),
  });
  const startFn = () =>
    vi.fn(() => {
      if (options.startThrows) throw new Error("start failed");
    });
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const ctx = {
    state: options.state ?? "running",
    currentTime: 0,
    sampleRate: 8000,
    destination: {},
    resume: vi.fn(options.resume ?? (() => Promise.resolve())),
    createDynamicsCompressor: () => ({
      ...node(),
      threshold: param(),
      knee: param(),
      ratio: param(),
      attack: param(),
      release: param(),
    }),
    createGain: () => {
      const gain = { ...node(), gain: param() };
      gains.push(gain);
      return gain;
    },
    decodeAudioData: vi.fn(
      options.decode ??
        ((data: ArrayBuffer) => Promise.resolve({ name: new TextDecoder().decode(data) })),
    ),
    createBuffer: () => ({ getChannelData: () => new Float32Array(8000) }),
    createBufferSource: () => {
      const source = { ...node(), start: startFn(), stop: vi.fn(), loop: false, buffer: null };
      sources.push(source);
      return source;
    },
    createBiquadFilter: () => ({ ...node(), type: "", frequency: param() }),
    createOscillator: () => {
      const source = { ...node(), start: startFn(), stop: vi.fn(), type: "", frequency: param() };
      sources.push(source);
      return source;
    },
  };
  return { ctx, sources, gains };
};

describe("createSoundPlayer", () => {
  it("音符の数だけ音源を予約し、最初に鳴らすまで AudioContext を作らない", () => {
    const { ctx, sources } = fakeAudio();
    const create = vi.fn(() => ctx as unknown as AudioContext);
    const player = createSoundPlayer(create, undefined, { sampleData: SAMPLE_DATA });
    expect(create).not.toHaveBeenCalled();
    player.play(OPEN);
    expect(create).toHaveBeenCalledTimes(1);
    expect(sources).toHaveLength(notesLength(OPEN));
    expect(sources.every((source) => source.start.mock.calls.length === 1)).toBe(true);
  });

  it("消音にすると、少し待ってから鳴っている音をすべて止め、消音のあいだは予約しない", () => {
    vi.useFakeTimers();
    try {
      const { ctx, sources } = fakeAudio();
      const player = createSoundPlayer(() => ctx as unknown as AudioContext, undefined, {
        sampleData: SAMPLE_DATA,
      });
      player.play(OPEN);
      const scheduled = sources.length;
      player.setAudible(false);
      vi.advanceTimersByTime(200);
      expect(sources.every((source) => source.stop.mock.calls.length >= 2)).toBe(true);
      player.play(OPEN);
      expect(sources).toHaveLength(scheduled);
    } finally {
      vi.useRealTimers();
    }
  });

  it("再開できない AudioContext でも例外を投げず、警告は 1 回だけ", async () => {
    const { ctx } = fakeAudio({
      state: "suspended",
      resume: () => Promise.reject(new Error("blocked")),
    });
    const warn = vi.fn();
    const player = createSoundPlayer(() => ctx as unknown as AudioContext, warn, {
      sampleData: SAMPLE_DATA,
    });
    expect(() => player.play(OPEN)).not.toThrow();
    expect(() => player.play(OPEN)).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("AudioContext を作れなくても例外を投げない", () => {
    const warn = vi.fn();
    const player = createSoundPlayer(() => {
      throw new Error("no audio");
    }, warn);
    expect(() => player.play(OPEN)).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("止まっている AudioContext には予約せず、動き出したあとに古い音を鳴らさない", () => {
    const { ctx, sources } = fakeAudio({
      state: "suspended",
      resume: () => new Promise<void>(() => {}),
    });
    const player = createSoundPlayer(() => ctx as unknown as AudioContext, vi.fn(), {
      sampleData: SAMPLE_DATA,
    });
    for (let i = 0; i < 20; i += 1) player.play(OPEN);
    expect(sources).toHaveLength(0);
    expect(ctx.resume).toHaveBeenCalled();

    ctx.state = "running";
    player.play(TICK);
    expect(sources).toHaveLength(notesLength(TICK));
  });

  it("消音の操作で AudioContext が例外を投げても、呼び出し元へ伝えず、警告は 1 回だけ", () => {
    const { ctx } = fakeAudio({ cancelThrows: true });
    const warn = vi.fn();
    const player = createSoundPlayer(() => ctx as unknown as AudioContext, warn, {
      sampleData: SAMPLE_DATA,
    });
    player.play(TICK);
    expect(() => player.setAudible(false)).not.toThrow();
    expect(() => player.setAudible(true)).not.toThrow();
    expect(() => player.setAudible(false)).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("start が例外を投げた音は、止める音として登録されない", () => {
    vi.useFakeTimers();
    try {
      const { ctx, sources } = fakeAudio({ startThrows: true });
      const warn = vi.fn();
      const player = createSoundPlayer(() => ctx as unknown as AudioContext, warn, {
        sampleData: SAMPLE_DATA,
      });
      expect(() => player.play(OPEN)).not.toThrow();
      expect(warn).toHaveBeenCalledTimes(1);
      player.setAudible(false);
      vi.advanceTimersByTime(200);
      expect(sources.every((source) => source.stop.mock.calls.length === 0)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  describe("録音", () => {
    const FEVER = getSound("fever");
    const decoded = async (
      options: Parameters<typeof fakeAudio>[0] = {},
      random: () => number = () => 0,
    ) => {
      const audio = fakeAudio(options);
      const warn = vi.fn();
      const player = createSoundPlayer(() => audio.ctx as unknown as AudioContext, warn, {
        sampleData: SAMPLE_DATA,
        random,
      });
      return { ...audio, warn, player };
    };

    it("prepare で先に復号しておけば、最初に鳴らす音が録音でも鳴る", async () => {
      const { ctx, sources, player, warn } = await decoded();
      player.prepare();
      expect(ctx.decodeAudioData).toHaveBeenCalledTimes(SAMPLE_NAMES.length);
      await flush();
      player.play(FEVER);
      expect(sources).toHaveLength(1);
      expect(sources[0]?.start).toHaveBeenCalledTimes(1);
      expect(warn).not.toHaveBeenCalled();
    });

    it("prepare は AudioContext を作れなくても例外を投げない", () => {
      const warn = vi.fn();
      const player = createSoundPlayer(
        () => {
          throw new Error("no audio");
        },
        warn,
        { sampleData: SAMPLE_DATA },
      );
      expect(() => player.prepare()).not.toThrow();
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it("最初に鳴らすときに、すべての録音の復号を始め、復号した録音を鳴らす", async () => {
      const { ctx, sources, gains, player, warn } = await decoded();
      player.play(OPEN);
      expect(ctx.decodeAudioData).toHaveBeenCalledTimes(SAMPLE_NAMES.length);
      await flush();
      const before = sources.length;
      player.play(FEVER);
      const started = sources.slice(before);
      expect(started).toHaveLength(1);
      expect(started[0]?.buffer).toEqual({ name: "fever-crowd-cheer-win" });
      expect(started[0]?.start).toHaveBeenCalledTimes(1);
      expect(gains.some((g) => g.gain.value === (FEVER.kind === "samples" ? FEVER.gain : -1))).toBe(
        true,
      );
      expect(warn).not.toHaveBeenCalled();
    });

    it("変種は注入した乱数で選ぶ", async () => {
      const picks: string[] = [];
      for (const value of [0, 0.4, 0.99]) {
        const { sources, player } = await decoded({}, () => value);
        player.play(OPEN);
        await flush();
        const before = sources.length;
        player.play(FEVER);
        picks.push(sources.slice(before)[0]?.buffer?.name ?? "");
      }
      expect(picks).toEqual(["fever-crowd-cheer-win", "fever-hooray", "fever-short-crowd-cheer"]);
    });

    it("復号が終わる前の録音は、黙って鳴らさない", async () => {
      const { sources, player, warn } = await decoded({ decode: () => new Promise(() => {}) });
      player.play(FEVER);
      player.play(FEVER);
      expect(sources).toHaveLength(0);
      expect(warn).not.toHaveBeenCalled();
    });

    it("復号に失敗した録音は鳴らさず、警告は 1 回だけ。合成の音は鳴る", async () => {
      const { sources, player, warn } = await decoded({
        decode: () => Promise.reject(new Error("bad data")),
      });
      expect(() => player.play(FEVER)).not.toThrow();
      await flush();
      expect(() => player.play(FEVER)).not.toThrow();
      expect(sources).toHaveLength(0);
      expect(warn).toHaveBeenCalledTimes(1);
      player.play(OPEN);
      expect(sources).toHaveLength(notesLength(OPEN));
    });

    it("止まっている AudioContext には、復号済みの録音も予約しない", async () => {
      const { ctx, sources, player } = await decoded({
        state: "suspended",
        resume: () => new Promise<void>(() => {}),
      });
      player.play(FEVER);
      await flush();
      player.play(FEVER);
      expect(sources).toHaveLength(0);
      ctx.state = "running";
      player.play(FEVER);
      expect(sources).toHaveLength(1);
    });

    it("消音にすると、鳴っている録音も止める", async () => {
      vi.useFakeTimers();
      try {
        const { sources, player } = await decoded();
        player.play(OPEN);
        await vi.advanceTimersByTimeAsync(0);
        const before = sources.length;
        player.play(FEVER);
        player.setAudible(false);
        vi.advanceTimersByTime(200);
        const sample = sources[before];
        expect(sample?.stop).toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("start が例外を投げた録音は、止める音として登録されず、例外も伝わらない", async () => {
      vi.useFakeTimers();
      try {
        const { sources, player, warn } = await decoded({ startThrows: true });
        player.play(FEVER);
        await vi.advanceTimersByTimeAsync(0);
        expect(warn).not.toHaveBeenCalled();
        expect(() => player.play(FEVER)).not.toThrow();
        expect(warn).toHaveBeenCalledTimes(1);
        player.setAudible(false);
        vi.advanceTimersByTime(200);
        expect(sources.every((source) => source.stop.mock.calls.length === 0)).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
