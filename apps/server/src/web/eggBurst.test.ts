import { describe, expect, it } from "vitest";
import {
  BURST_MAX,
  ESCALATE_TAPS,
  HEAT_WINDOW_MS,
  LANES,
  MAX_ACTIVE,
  WALL_SIZE,
  createEgg,
} from "./eggBurst";

const setup = (reducedMotion = false) => {
  let clock = 0;
  let seed = 1;
  const egg = createEgg({
    now: () => clock,
    // 決まった並びの乱数。テストの結果が毎回同じになればよい。
    random: () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    },
    reducedMotion: () => reducedMotion,
  });
  return {
    tap: (active = 0) => egg.tap(active),
    wait: (ms: number) => {
      clock += ms;
    },
  };
};

describe("createEgg", () => {
  it("1 回触ると、小さなコメントが数個とジグザグの揺れが返る", () => {
    const { tap } = setup();
    const reaction = tap();

    expect(reaction.kick).toBe(true);
    expect(reaction.escalated).toBe(false);
    expect(reaction.items.length).toBeGreaterThanOrEqual(1);
    expect(reaction.items.length).toBeLessThanOrEqual(BURST_MAX);
    expect(reaction.items.every(({ big }) => !big)).toBe(true);
    expect(reaction.items.every(({ lane }) => lane >= 0 && lane < LANES)).toBe(true);
  });

  it("連打しても、1 回の塊は上限を超えず、連打した方が塊は大きくなる", () => {
    const { tap, wait } = setup();
    const sizes: number[] = [];
    for (let index = 0; index < ESCALATE_TAPS - 1; index += 1) {
      sizes.push(tap().items.length);
      wait(100);
    }

    expect(Math.max(...sizes)).toBeLessThanOrEqual(BURST_MAX);
    expect(sizes.at(-1)).toBeGreaterThan(sizes[0] ?? 0);
  });

  it("1 回の塊は、別々の段に流れる (同じ段で文字が重ならない)", () => {
    const { tap, wait } = setup();
    for (let index = 0; index < ESCALATE_TAPS - 1; index += 1) {
      const lanes = tap().items.map(({ lane }) => lane);
      expect(new Set(lanes).size).toBe(lanes.length);
      wait(100);
    }
  });

  it("画面に出ている数が上限に近いと、残りの枠の分しか出さない", () => {
    const { tap } = setup();

    expect(tap(MAX_ACTIVE - 1).items).toHaveLength(1);
    expect(tap(MAX_ACTIVE).items).toHaveLength(0);
  });

  it("短い間に何度も触ると、大きな場面が 1 度だけ起きる", () => {
    const { tap, wait } = setup();
    const reactions = Array.from({ length: ESCALATE_TAPS + 6 }, () => {
      wait(100);
      return tap();
    });

    const escalated = reactions.filter(({ escalated: fired }) => fired);
    expect(escalated).toHaveLength(1);
    const scene = escalated[0]?.items ?? [];
    expect(scene.filter(({ big }) => big)).toHaveLength(1);
    expect(scene.filter(({ big }) => big)[0]?.text).toBe("弾幕！");
    expect(scene.length).toBeGreaterThanOrEqual(WALL_SIZE);
    expect(reactions.indexOf(escalated[0]!)).toBe(ESCALATE_TAPS - 1);
  });

  it("触る間隔が空いていれば、熱は溜まらず大きな場面にならない", () => {
    const { tap, wait } = setup();
    const fired = Array.from({ length: ESCALATE_TAPS * 2 }, () => {
      wait(HEAT_WINDOW_MS / (ESCALATE_TAPS - 2));
      return tap().escalated;
    });

    expect(fired.some(Boolean)).toBe(false);
  });

  it("しばらく触らず熱が冷めたら、もう一度大きな場面が起きる", () => {
    const { tap, wait } = setup();
    const heatUp = (): boolean[] =>
      Array.from({ length: ESCALATE_TAPS }, () => {
        wait(100);
        return tap().escalated;
      });

    expect(heatUp().filter(Boolean)).toHaveLength(1);
    wait(HEAT_WINDOW_MS + 1);
    expect(heatUp().filter(Boolean)).toHaveLength(1);
  });

  it("大きな場面でも枠の上限を守り、大きな 1 行は必ず残す", () => {
    const { tap, wait } = setup();
    let scene = tap(MAX_ACTIVE - 10);
    for (let index = 1; index < ESCALATE_TAPS; index += 1) {
      wait(100);
      scene = tap(MAX_ACTIVE - 10);
    }

    expect(scene.escalated).toBe(true);
    expect(scene.items.length).toBeLessThanOrEqual(10);
    expect(scene.items.some(({ big }) => big)).toBe(true);
  });

  it("視差効果を減らす設定では、何も飛ばさず、点を光らせるだけ", () => {
    const { tap, wait } = setup(true);
    const reactions = Array.from({ length: ESCALATE_TAPS + 2 }, () => {
      wait(100);
      return tap();
    });

    for (const reaction of reactions) {
      expect(reaction.items).toHaveLength(0);
      expect(reaction.kick).toBe(false);
      expect(reaction.escalated).toBe(false);
      expect(reaction.pulse).toBe(true);
    }
  });
});
