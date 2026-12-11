/** 秒読みの音を鳴らす回数。締め切り前の最後の 5 秒。 */
export const TICK_COUNT = 5;
const TICK_INTERVAL_MS = 1000;

export type Tick = Readonly<{ delayMs: number; final: boolean }>;

/**
 * 締め切り `closesAt` の前の最後の 5 秒に、1 秒おきに鳴らす音の予定 (今から何ミリ秒後か。最後の 1 つだけ `final`)。
 * 画面の秒数 (切り上げ) が 5, 4, 3, 2, 1 に変わる瞬間に合わせる。すでに過ぎた分は含めない。
 */
export const quizTickSchedule = (closesAt: number, now: number): readonly Tick[] => {
  if (!Number.isFinite(closesAt) || !Number.isFinite(now)) return [];
  return Array.from({ length: TICK_COUNT }, (_, index) => TICK_COUNT - index)
    .map((remainingSeconds) => ({
      delayMs: closesAt - remainingSeconds * TICK_INTERVAL_MS - now,
      final: remainingSeconds === 1,
    }))
    .filter((tick) => tick.delayMs >= 0);
};

export type TickTimers = Readonly<{
  now: () => number;
  setTimeout: (callback: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}>;

/**
 * 秒読みの音を予約する。戻り値を呼ぶと、まだ鳴っていない分をすべて取り消す
 * (クイズを早く閉じたとき、取り消したときに、あとから鳴らないようにする)。
 */
export const startQuizTicks = (
  closesAt: number,
  onTick: (final: boolean) => void,
  timers: TickTimers,
): (() => void) => {
  const handles = quizTickSchedule(closesAt, timers.now()).map((tick) =>
    timers.setTimeout(() => onTick(tick.final), tick.delayMs),
  );
  return () => {
    for (const handle of handles) timers.clearTimeout(handle);
  };
};
