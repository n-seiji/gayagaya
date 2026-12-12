import { createLimiterState, decideSound, type LimiterState } from "./limiter";
import { createSoundPlayer, type SoundPlayer } from "./player";
import { startQuizTicks } from "./quizTicks";
import { getSound, type SoundName } from "./sounds";

export type SoundEngine = Readonly<{
  /** 間引きを通ったときだけ鳴らす。消音のときは何もしない。 */
  play: (name: SoundName) => void;
  /** main から届く、鳴らしてよいか。`false` で予約済みの秒読みも止める。 */
  setEnabled: (enabled: boolean) => void;
  /** 締め切りまでの最後の 5 秒に、秒読みの音を 1 秒おきに鳴らす。前の予約は取り消す。 */
  startQuizTicks: (closesAt: number) => void;
  stopQuizTicks: () => void;
}>;

/**
 * 効果音をまとめる。まだ main から状態が届いていないうちは消音で、鳴らさない
 * (消音の設定のまま起動したときに、最初の 1 回が鳴ってしまわないように)。
 */
export const createSoundEngine = (
  player: SoundPlayer = createSoundPlayer(),
  now: () => number = Date.now,
): SoundEngine => {
  let enabled = false;
  let limiter: LimiterState = createLimiterState();
  let cancelTicks: (() => void) | undefined;

  const play = (name: SoundName): void => {
    if (!enabled) return;
    const decision = decideSound(limiter, name, now());
    limiter = decision.state;
    if (decision.play) player.play(getSound(name));
  };

  const stopQuizTicks = (): void => {
    cancelTicks?.();
    cancelTicks = undefined;
  };

  return {
    play,
    setEnabled: (next) => {
      enabled = next;
      if (!next) stopQuizTicks();
      else player.prepare();
      player.setAudible(next);
    },
    startQuizTicks: (closesAt) => {
      stopQuizTicks();
      if (!enabled) return;
      cancelTicks = startQuizTicks(
        closesAt,
        (final) => play(final ? "quizTickFinal" : "quizTick"),
        {
          now,
          setTimeout: (callback, ms) => setTimeout(callback, ms),
          clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
        },
      );
    },
    stopQuizTicks,
  };
};
