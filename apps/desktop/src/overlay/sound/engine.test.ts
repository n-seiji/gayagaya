import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSoundEngine } from "./engine";
import type { SoundPlayer } from "./player";
import { getSound } from "./sounds";

const fakePlayer = () => {
  const play = vi.fn<SoundPlayer["play"]>();
  const setAudible = vi.fn<SoundPlayer["setAudible"]>();
  const prepare = vi.fn<SoundPlayer["prepare"]>();
  return {
    play,
    setAudible,
    prepare,
    player: { play, setAudible, prepare } satisfies SoundPlayer,
  };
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
    expect(play).toHaveBeenCalledWith(getSound("highTip"));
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
    expect(play).toHaveBeenLastCalledWith(getSound("quizTickFinal"));
  });
});

describe("録音の準備", () => {
  it("鳴らしてよい状態になったら、最初の音を待たせないよう先に準備する。消音では準備しない", () => {
    const { player, prepare } = fakePlayer();
    const engine = createSoundEngine(player, () => 0);
    engine.setEnabled(false);
    expect(prepare).not.toHaveBeenCalled();
    engine.setEnabled(true);
    expect(prepare).toHaveBeenCalledTimes(1);
  });
});
