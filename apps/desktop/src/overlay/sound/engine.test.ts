import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSoundEngine } from "./engine";
import type { SoundPlayer } from "./player";
import { soundNotes } from "./sounds";

const fakePlayer = () => {
  const play = vi.fn<SoundPlayer["play"]>();
  const setAudible = vi.fn<SoundPlayer["setAudible"]>();
  return { play, setAudible, player: { play, setAudible } satisfies SoundPlayer };
};

describe("createSoundEngine", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => vi.useRealTimers());

  it("main から状態が届くまでは鳴らさない", () => {
    const { player, play } = fakePlayer();
    createSoundEngine(player).play("highTip");
    expect(play).not.toHaveBeenCalled();
  });

  it("有効なら鳴らし、間隔の内の 2 回目は捨てる", () => {
    const { player, play } = fakePlayer();
    const engine = createSoundEngine(player);
    engine.setEnabled(true);
    engine.play("highTip");
    engine.play("highTip");
    expect(play).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledWith(soundNotes("highTip"));
  });

  it("消音にすると、何も予約せず、プレイヤーも止める", () => {
    const { player, play, setAudible } = fakePlayer();
    const engine = createSoundEngine(player);
    engine.setEnabled(true);
    engine.setEnabled(false);
    engine.play("milestone");
    expect(play).not.toHaveBeenCalled();
    expect(setAudible).toHaveBeenLastCalledWith(false);
  });

  it("秒読みは、消音にした瞬間に止まる", () => {
    const { player, play } = fakePlayer();
    const engine = createSoundEngine(player);
    engine.setEnabled(true);
    engine.startQuizTicks(10_000);
    vi.advanceTimersByTime(6_000);
    expect(play).toHaveBeenCalledTimes(2);
    engine.setEnabled(false);
    vi.advanceTimersByTime(10_000);
    expect(play).toHaveBeenCalledTimes(2);
  });

  it("秒読みは、止めたあとに鳴らない", () => {
    const { player, play } = fakePlayer();
    const engine = createSoundEngine(player);
    engine.setEnabled(true);
    engine.startQuizTicks(10_000);
    engine.stopQuizTicks();
    vi.advanceTimersByTime(10_000);
    expect(play).not.toHaveBeenCalled();
  });

  it("秒読みの最後の 1 つは高い音", () => {
    const { player, play } = fakePlayer();
    const engine = createSoundEngine(player);
    engine.setEnabled(true);
    engine.startQuizTicks(6_000);
    vi.advanceTimersByTime(6_000);
    expect(play).toHaveBeenCalledTimes(5);
    expect(play).toHaveBeenLastCalledWith(soundNotes("quizTickFinal"));
  });
});
