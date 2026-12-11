import { describe, expect, it, vi } from "vitest";
import { createSoundPlayer } from "./player";
import { soundNotes } from "./sounds";

// Web Audio の最小の偽物。音は出ず、作った部品と呼び出しだけを記録する。
const fakeAudio = (
  options: {
    state?: string;
    resume?: () => Promise<void>;
    startThrows?: boolean;
    cancelThrows?: boolean;
  } = {},
) => {
  const sources: { stop: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn> }[] = [];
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
    createGain: () => ({ ...node(), gain: param() }),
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
  return { ctx, sources };
};

describe("createSoundPlayer", () => {
  it("音符の数だけ音源を予約し、最初に鳴らすまで AudioContext を作らない", () => {
    const { ctx, sources } = fakeAudio();
    const create = vi.fn(() => ctx as unknown as AudioContext);
    const player = createSoundPlayer(create);
    expect(create).not.toHaveBeenCalled();
    player.play(soundNotes("highTip"));
    expect(create).toHaveBeenCalledTimes(1);
    expect(sources).toHaveLength(soundNotes("highTip").length);
    expect(sources.every((source) => source.start.mock.calls.length === 1)).toBe(true);
  });

  it("消音にすると、少し待ってから鳴っている音をすべて止め、消音のあいだは予約しない", () => {
    vi.useFakeTimers();
    try {
      const { ctx, sources } = fakeAudio();
      const player = createSoundPlayer(() => ctx as unknown as AudioContext);
      player.play(soundNotes("quizOpen"));
      const scheduled = sources.length;
      player.setAudible(false);
      vi.advanceTimersByTime(200);
      expect(sources.every((source) => source.stop.mock.calls.length >= 2)).toBe(true);
      player.play(soundNotes("quizOpen"));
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
    const player = createSoundPlayer(() => ctx as unknown as AudioContext, warn);
    expect(() => player.play(soundNotes("highTip"))).not.toThrow();
    expect(() => player.play(soundNotes("highTip"))).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("AudioContext を作れなくても例外を投げない", () => {
    const warn = vi.fn();
    const player = createSoundPlayer(() => {
      throw new Error("no audio");
    }, warn);
    expect(() => player.play(soundNotes("highTip"))).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("止まっている AudioContext には予約せず、動き出したあとに古い音を鳴らさない", () => {
    const { ctx, sources } = fakeAudio({
      state: "suspended",
      resume: () => new Promise<void>(() => {}),
    });
    const player = createSoundPlayer(() => ctx as unknown as AudioContext, vi.fn());
    for (let i = 0; i < 20; i += 1) player.play(soundNotes("highTip"));
    expect(sources).toHaveLength(0);
    expect(ctx.resume).toHaveBeenCalled();

    ctx.state = "running";
    player.play(soundNotes("quizTick"));
    expect(sources).toHaveLength(soundNotes("quizTick").length);
  });

  it("消音の操作で AudioContext が例外を投げても、呼び出し元へ伝えず、警告は 1 回だけ", () => {
    const { ctx } = fakeAudio({ cancelThrows: true });
    const warn = vi.fn();
    const player = createSoundPlayer(() => ctx as unknown as AudioContext, warn);
    player.play(soundNotes("quizTick"));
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
      const player = createSoundPlayer(() => ctx as unknown as AudioContext, warn);
      expect(() => player.play(soundNotes("highTip"))).not.toThrow();
      expect(warn).toHaveBeenCalledTimes(1);
      player.setAudible(false);
      vi.advanceTimersByTime(200);
      expect(sources.every((source) => source.stop.mock.calls.length === 0)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
