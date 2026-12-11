import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { quizTickSchedule, startQuizTicks, type TickTimers } from "./quizTicks";

describe("quizTickSchedule", () => {
  it("締め切りの 5 秒前から 1 秒おきに 5 つ、最後だけ final", () => {
    expect(quizTickSchedule(20_000, 0)).toEqual([
      { delayMs: 15_000, final: false },
      { delayMs: 16_000, final: false },
      { delayMs: 17_000, final: false },
      { delayMs: 18_000, final: false },
      { delayMs: 19_000, final: true },
    ]);
  });

  it("途中から始めたら、過ぎた分は含めない", () => {
    expect(quizTickSchedule(20_000, 17_500).map((tick) => tick.delayMs)).toEqual([500, 1_500]);
  });

  it("締め切りまで 5 秒に満たない出題は、残りの分だけ鳴らす", () => {
    expect(quizTickSchedule(2_500, 0)).toEqual([
      { delayMs: 500, final: false },
      { delayMs: 1_500, final: true },
    ]);
  });

  it("締め切りを過ぎていたら何も鳴らさない", () => {
    expect(quizTickSchedule(10_000, 10_000)).toEqual([]);
    expect(quizTickSchedule(10_000, 12_000)).toEqual([]);
  });

  it("有限でない時刻では何も鳴らさない", () => {
    expect(quizTickSchedule(Number.NaN, 0)).toEqual([]);
    expect(quizTickSchedule(1000, Number.POSITIVE_INFINITY)).toEqual([]);
  });
});

describe("startQuizTicks", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const timers: TickTimers = {
    now: () => Date.now(),
    setTimeout: (callback, ms) => setTimeout(callback, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };

  it("予定の時刻に鳴らす", () => {
    vi.setSystemTime(0);
    const ticks: boolean[] = [];
    startQuizTicks(10_000, (final) => ticks.push(final), timers);
    vi.advanceTimersByTime(4_999);
    expect(ticks).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(ticks).toEqual([false]);
    vi.advanceTimersByTime(5_000);
    expect(ticks).toEqual([false, false, false, false, true]);
  });

  it("取り消すと、まだ鳴っていない分は鳴らない", () => {
    vi.setSystemTime(0);
    const ticks: boolean[] = [];
    const cancel = startQuizTicks(10_000, (final) => ticks.push(final), timers);
    vi.advanceTimersByTime(6_000);
    expect(ticks).toHaveLength(2);
    cancel();
    vi.advanceTimersByTime(10_000);
    expect(ticks).toHaveLength(2);
  });
});
