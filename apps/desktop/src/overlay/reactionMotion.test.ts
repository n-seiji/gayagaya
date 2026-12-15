import { REACTION_IDS, type ReactionId } from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import { reactionMotion } from "./reactionMotion";

const SCREEN = { width: 1600, height: 1000 } as const;
const SIZE = 48;

const motionOf = (reaction: ReactionId, random: () => number, reduced = false) =>
  reactionMotion({ reaction, screen: SCREEN, size: SIZE, random, reduced });

/** 乱数を固定する。0.1 / 0.5 / 0.9 で下限寄り・中間・上限寄りの値を試す。 */
const RANDOMS = [0.1, 0.5, 0.9].map((value) => () => value);

type Pose = { x: number; y: number; scales: number[]; rotations: number[]; opacity: number };

const poseOf = (frame: Keyframe): Pose => {
  const transform = String(frame.transform);
  const translate = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(transform);
  const scales = [...transform.matchAll(/scale\((-?[\d.]+)(?:, (-?[\d.]+))?\)/g)].flatMap((m) =>
    m
      .slice(1)
      .filter((v) => v !== undefined)
      .map(Number),
  );
  const rotations = [...transform.matchAll(/rotate\((-?[\d.]+)deg\)/g)].map((m) => Number(m[1]));
  return {
    x: Number(translate?.[1]),
    y: Number(translate?.[2]),
    scales,
    rotations,
    opacity: Number(frame.opacity),
  };
};

const poses = (reaction: ReactionId, random: () => number): Pose[] =>
  motionOf(reaction, random).frames.map(poseOf);

describe("reactionMotion", () => {
  it.each(["police", "ambulance", "racecar"] as const)(
    "%s は右端の外から左端の外へ、画面の下の帯を走る",
    (reaction) => {
      for (const random of RANDOMS) {
        const path = poses(reaction, random);
        const first = path[0]!;
        const last = path[path.length - 1]!;
        expect(first.x).toBeGreaterThanOrEqual(SCREEN.width);
        expect(last.x).toBeLessThanOrEqual(-SIZE);
        for (const pose of path) {
          expect(pose.y).toBeGreaterThanOrEqual(SCREEN.height * 0.7);
          expect(pose.y).toBeLessThanOrEqual(SCREEN.height * 0.92);
        }
      }
    },
  );

  it("レーシングカーはパトカーより短い時間で走り抜ける", () => {
    const random = () => 0.5;
    expect(motionOf("racecar", random).durationMs).toBeLessThan(
      motionOf("police", random).durationMs,
    );
  });

  it("パトカーは上へ浮かず、細かく上下に跳ねる", () => {
    const ys = poses("police", () => 0.5).map((pose) => pose.y);
    const range = Math.max(...ys) - Math.min(...ys);
    expect(range).toBeGreaterThanOrEqual(2);
    expect(range).toBeLessThanOrEqual(6);
  });

  it("カニは左右どちらへ歩くときも画面の一番下の帯にいて、右へ歩くときは裏返る", () => {
    for (const random of RANDOMS) {
      const motion = motionOf("crab", random);
      const path = motion.frames.map(poseOf);
      for (const pose of path) {
        expect(pose.y).toBeGreaterThanOrEqual(SCREEN.height * 0.88);
        expect(pose.y).toBeLessThanOrEqual(SCREEN.height * 0.95);
      }
      const goesRight = path[path.length - 1]!.x > path[0]!.x;
      const flipped = String(motion.frames[motion.frames.length - 1]!.transform).includes(
        "scale(-",
      );
      expect(flipped).toBe(goesRight);
    }
    // 乱数が小さいときと大きいときで、歩く向きが分かれる。
    const ends = [0.1, 0.9].map((value) => {
      const path = poses("crab", () => value);
      return path[path.length - 1]!.x > path[0]!.x;
    });
    expect(new Set(ends).size).toBe(2);
  });

  it("ロケットは画面の上端より上で終わる", () => {
    for (const random of RANDOMS) {
      const path = poses("rocket", random);
      expect(path[path.length - 1]!.y).toBeLessThanOrEqual(-SIZE);
      expect(path[0]!.y).toBeGreaterThan(SCREEN.height / 2);
    }
  });

  it("どのリアクションも、見えない状態か画面の外で終わる", () => {
    const offscreen = (pose: Pose): boolean =>
      pose.opacity === 0 ||
      pose.x >= SCREEN.width ||
      pose.x <= -SIZE ||
      pose.y >= SCREEN.height ||
      pose.y <= -SIZE;
    for (const reaction of REACTION_IDS) {
      for (const random of RANDOMS) {
        const path = poses(reaction, random);
        expect(offscreen(path[path.length - 1]!), `${reaction} の終わり`).toBe(true);
      }
    }
  });

  it("どのリアクションも、最初の 250 ミリ秒で小さい状態から膨らんで 1 に落ち着く", () => {
    for (const reaction of REACTION_IDS) {
      const motion = motionOf(reaction, () => 0.5);
      const start = poseOf(motion.frames[0]!);
      expect(Math.abs(start.scales[0]!), `${reaction} の最初`).toBeLessThanOrEqual(0.3);

      const inPop = motion.frames.filter(
        (frame) => (frame.offset as number) * motion.durationMs <= 250,
      );
      const peak = Math.max(...inPop.map((frame) => Math.abs(poseOf(frame).scales[0]!)));
      expect(peak, `${reaction} の膨らみ`).toBeGreaterThanOrEqual(1.1);

      const settled = motion.frames.find(
        (frame) => Math.abs((frame.offset as number) * motion.durationMs - 250) < 1,
      );
      // ハートと拍手は自前の拡大縮小を重ねるので、ぽんっだけで 1 になる絵文字に限る。
      if (reaction !== "heart" && reaction !== "clap") {
        expect(Math.abs(poseOf(settled!).scales[0]!), `${reaction} の落ち着き`).toBe(1);
      } else {
        expect(settled, `${reaction} の 250 ミリ秒の点`).toBeDefined();
      }
    }
  });

  it("どのリアクションも、キーフレームの offset は 0 から 1 まで減らない", () => {
    for (const reaction of REACTION_IDS) {
      for (const reduced of [false, true]) {
        for (const random of RANDOMS) {
          const frames = motionOf(reaction, random, reduced).frames;
          // WAAPI は、先頭と末尾の offset を省くと 0 と 1 として扱う。
          const offsets = frames.map(
            (f, i) => f.offset ?? (i === 0 ? 0 : i === frames.length - 1 ? 1 : NaN),
          );
          const label = `${reaction} reduced=${reduced}`;
          expect(offsets[0], label).toBe(0);
          expect(offsets[offsets.length - 1], label).toBe(1);
          offsets.slice(1).forEach((offset, i) => {
            expect(offset, label).toBeGreaterThanOrEqual(offsets[i]!);
          });
        }
      }
    }
  });

  it("大きい絵文字でも、車とカニは画面の下に切れない", () => {
    const size = 94;
    for (const screen of [
      { width: 1920, height: 1080 },
      { width: 1280, height: 720 },
    ]) {
      for (const reaction of ["police", "ambulance", "racecar", "crab"] as const) {
        for (const value of [0, 0.1, 0.5, 0.9, 0.999]) {
          const { frames } = reactionMotion({
            reaction,
            screen,
            size,
            random: () => value,
            reduced: false,
          });
          for (const frame of frames) {
            expect(poseOf(frame).y + size, `${reaction} ${screen.height}`).toBeLessThanOrEqual(
              screen.height,
            );
          }
        }
      }
    }
  });

  it("動きを減らす設定では、どのリアクションも回転も拡大縮小も付けない", () => {
    for (const reaction of REACTION_IDS) {
      const motion = motionOf(reaction, () => 0.5, true);
      for (const frame of motion.frames) {
        const pose = poseOf(frame);
        expect(
          pose.rotations.every((deg) => deg === 0),
          reaction,
        ).toBe(true);
        expect(
          pose.scales.every((scale) => scale === 1),
          reaction,
        ).toBe(true);
      }
      // 下から上へ、まっすぐ浮かぶだけ。
      const xs = new Set(motion.frames.map((frame) => poseOf(frame).x));
      expect(xs.size).toBe(1);
      const first = poseOf(motion.frames[0]!);
      const last = poseOf(motion.frames[motion.frames.length - 1]!);
      expect(first.y).toBeGreaterThanOrEqual(SCREEN.height);
      expect(last.y).toBeLessThan(0);
    }
  });
});
