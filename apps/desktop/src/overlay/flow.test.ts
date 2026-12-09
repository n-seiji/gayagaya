import { DIRECTIONS, type Direction } from "@nico-dou/shared";
import { describe, expect, it } from "vitest";
import {
  allocateLane,
  computeFlowRoute,
  flowFrames,
  laneCountFor,
  type FlowPosition,
} from "./flow";

type Size = Readonly<{ width: number; height: number }>;

/** 要素の矩形が画面と重なっていない (完全に画面の外) かどうか。 */
const isOutside = (pos: FlowPosition, text: Size, screen: Size): boolean =>
  pos.x >= screen.width ||
  pos.x + text.width <= 0 ||
  pos.y >= screen.height ||
  pos.y + text.height <= 0;

/** 要素を置いたまま直線移動するとき、途中で画面と重なる瞬間があるかどうか。 */
const passesThroughScreen = (
  start: FlowPosition,
  end: FlowPosition,
  text: Size,
  screen: Size,
): boolean => {
  for (let i = 0; i <= 200; i += 1) {
    const t = i / 200;
    const x = start.x + (end.x - start.x) * t;
    const y = start.y + (end.y - start.y) * t;
    if (x < screen.width && x + text.width > 0 && y < screen.height && y + text.height > 0)
      return true;
  }
  return false;
};

const routeFor = (
  direction: Direction,
  screen: Size,
  text: Size,
  lane: number,
): ReturnType<typeof computeFlowRoute> =>
  computeFlowRoute({
    direction,
    screenWidth: screen.width,
    screenHeight: screen.height,
    textWidth: text.width,
    textHeight: text.height,
    lane,
  });

/** 斜めの向きごとの入ってくる側の 2 辺 (start が乗る辺を表す述語)。 */
const ENTRY_EDGE_CHECKS: Partial<
  Record<Direction, Array<(p: FlowPosition, t: Size, s: Size) => boolean>>
> = {
  "tl-br": [(p, t) => p.y === -t.height, (p, t) => p.x === -t.width],
  "tr-bl": [(p, t) => p.y === -t.height, (p, _t, s) => p.x === s.width],
  "bl-tr": [(p, _t, s) => p.y === s.height, (p, t) => p.x === -t.width],
  "br-tl": [(p, _t, s) => p.y === s.height, (p, _t, s) => p.x === s.width],
};

const SCREENS_AND_TEXTS: Array<{ screen: Size; text: Size }> = [
  { screen: { width: 1000, height: 800 }, text: { width: 200, height: 40 } },
  { screen: { width: 1440, height: 900 }, text: { width: 320, height: 48 } },
];

describe("computeFlowRoute", () => {
  it("8 方向すべてで開始と終了が画面の外にあり、途中が画面を通る", () => {
    for (const { screen, text } of [
      ...SCREENS_AND_TEXTS,
      { screen: { width: 800, height: 600 }, text: { width: 900, height: 50 } },
    ]) {
      for (const direction of DIRECTIONS) {
        for (const lane of [0, 1, 2, 5, 17, 999]) {
          const route = routeFor(direction, screen, text, lane);
          const label = `${direction} lane=${lane} screen=${screen.width}x${screen.height} text=${text.width}x${text.height}`;
          expect(isOutside(route.start, text, screen), `開始が画面の中にある: ${label}`).toBe(true);
          expect(isOutside(route.end, text, screen), `終了が画面の中にある: ${label}`).toBe(true);
          expect(
            passesThroughScreen(route.start, route.end, text, screen),
            `画面を通らない: ${label}`,
          ).toBe(true);
        }
      }
    }
  });

  it("横方向は行レーンの中、縦方向は列レーンの中にあり、向きの符号が合う", () => {
    const { screen, text } = SCREENS_AND_TEXTS[0] as { screen: Size; text: Size };
    for (const lane of [0, 1, 3, 999]) {
      for (const direction of ["rtl", "ltr"] as const) {
        const route = routeFor(direction, screen, text, lane);
        expect(route.start.y).toBeGreaterThanOrEqual(0);
        expect(route.start.y + text.height).toBeLessThanOrEqual(screen.height);
        expect(route.end.y).toBe(route.start.y);
      }
      for (const direction of ["ttb", "btt"] as const) {
        const route = routeFor(direction, screen, text, lane);
        expect(route.start.x).toBeGreaterThanOrEqual(0);
        expect(route.start.x + text.width).toBeLessThanOrEqual(screen.width);
        expect(route.end.x).toBe(route.start.x);
      }
    }
    expect(routeFor("rtl", screen, text, 0).start.x).toBeGreaterThan(
      routeFor("rtl", screen, text, 0).end.x,
    );
    expect(routeFor("ltr", screen, text, 0).start.x).toBeLessThan(
      routeFor("ltr", screen, text, 0).end.x,
    );
    expect(routeFor("ttb", screen, text, 0).start.y).toBeLessThan(
      routeFor("ttb", screen, text, 0).end.y,
    );
    expect(routeFor("btt", screen, text, 0).start.y).toBeGreaterThan(
      routeFor("btt", screen, text, 0).end.y,
    );
  });

  it("斜め方向は対角の符号で動き、レーンで入ってくる辺と開始位置が変わる", () => {
    const { screen, text } = SCREENS_AND_TEXTS[0] as { screen: Size; text: Size };
    const signs: Record<string, { sx: number; sy: number }> = {
      "tl-br": { sx: 1, sy: 1 },
      "tr-bl": { sx: -1, sy: 1 },
      "bl-tr": { sx: 1, sy: -1 },
      "br-tl": { sx: -1, sy: -1 },
    };
    for (const direction of Object.keys(signs) as Direction[]) {
      const { sx, sy } = signs[direction] as { sx: number; sy: number };
      const starts: FlowPosition[] = [];
      for (let lane = 0; lane < 40; lane += 1) {
        const route = routeFor(direction, screen, text, lane);
        starts.push(route.start);
        expect(Math.sign(route.end.x - route.start.x)).toBe(sx);
        expect(Math.sign(route.end.y - route.start.y)).toBe(sy);
      }
      // レーンを変えると、入ってくる側の両方の辺から来る開始位置が現れる。
      const checks = ENTRY_EDGE_CHECKS[direction] as Array<
        (p: FlowPosition, t: Size, s: Size) => boolean
      >;
      for (const onEdge of checks) {
        expect(starts.some((p) => onEdge(p, text, screen))).toBe(true);
      }
      // 開始位置がレーンによらず同じにはならない。
      const distinct = new Set(starts.map((p) => `${p.x},${p.y}`));
      expect(distinct.size).toBeGreaterThan(1);
    }
  });

  it("レーン番号が大きくても画面の中に収まるレーンへ寄せる", () => {
    const { screen, text } = SCREENS_AND_TEXTS[0] as { screen: Size; text: Size };
    for (const direction of DIRECTIONS) {
      const count = laneCountFor(direction, screen.width, screen.height, text.width, text.height);
      expect(count).toBeGreaterThan(0);
      const route = routeFor(direction, screen, text, count * 10 + 3);
      expect(isOutside(route.start, text, screen)).toBe(true);
      expect(passesThroughScreen(route.start, route.end, text, screen)).toBe(true);
    }
  });
});

describe("allocateLane", () => {
  it("古いほうの半分のレーンから選ぶ", () => {
    // 古い順は lane 2 (未使用), lane 0 (1000), lane 1 (5000)。前半 2 本が候補。
    expect(allocateLane([1000, 5000], 3, 9000, () => 0).lane).toBe(2);
    expect(allocateLane([1000, 5000], 3, 9000, () => 0.99).lane).toBe(0);
  });

  it("まだ使っていないレーンばかりのときは全レーンから選ぶ (上から順にならない)", () => {
    const picked = [0.1, 0.4, 0.6, 0.9].map((roll) => allocateLane([], 4, 1000, () => roll).lane);
    expect([...new Set(picked)].sort()).toEqual([0, 1, 2, 3]);
  });

  it("直前に使ったレーンは続けて選ばない", () => {
    for (const roll of [0, 0.5, 0.99]) {
      const first = allocateLane([], 3, 1000, () => roll);
      expect(allocateLane(first.lastUsedAt, 3, 2000, () => roll).lane).not.toBe(first.lane);
    }
  });

  it("選んだレーンだけを now で更新し、元の配列は変えない", () => {
    const input = [1000, 5000, 3000];
    const result = allocateLane(input, 3, 9000, () => 0);
    // 古い順は lane 0 (1000), lane 2 (3000), lane 1 (5000)。前半 2 本の先頭は lane 0。
    expect(result.lane).toBe(0);
    expect(result.lastUsedAt).toEqual([9000, 5000, 3000]);
    expect(input).toEqual([1000, 5000, 3000]);
  });
});

describe("flowFrames", () => {
  const { screen, text } = SCREENS_AND_TEXTS[0] as { screen: Size; text: Size };

  it("最初と最後は開始位置と終了位置そのもの", () => {
    for (const direction of DIRECTIONS) {
      const route = routeFor(direction, screen, text, 2);
      const frames = flowFrames(direction, route, 24);
      expect(frames[0]).toEqual({ offset: 0, x: route.start.x, y: route.start.y });
      expect(frames.at(-1)).toEqual({ offset: 1, x: route.end.x, y: route.end.y });
    }
  });

  it("まっすぐの向きは直線のまま", () => {
    const route = routeFor("rtl", screen, text, 0);
    expect(flowFrames("rtl", route, 24)).toHaveLength(2);
  });

  it("カーブとジグザグは進行方向と直角にずれる", () => {
    // ttb は真下への移動なので、ずれは横 (x) だけ。
    const down = routeFor("ttb", screen, text, 0);
    const zigzag = flowFrames("ttb", down, 20);
    expect(zigzag.map((frame) => frame.offset)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    for (const frame of zigzag) {
      expect(frame.y).toBeCloseTo(down.start.y + (down.end.y - down.start.y) * frame.offset);
    }
    expect(zigzag[1]?.x).not.toBe(zigzag[2]?.x);
    expect(zigzag[1]?.x).not.toBe(down.start.x + (down.end.x - down.start.x) * 0.25);

    // btt は真上への移動で、真ん中だけ横に膨らむカーブ。
    const up = routeFor("btt", screen, text, 0);
    const curve = flowFrames("btt", up, 20);
    expect(curve.map((frame) => frame.offset)).toEqual([0, 0.5, 1]);
    expect(Math.abs((curve[1]?.x ?? 0) - up.start.x)).toBeCloseTo(20);
  });

  it("振幅が 0 や壊れた値なら直線の上を通る", () => {
    const route = routeFor("ttb", screen, text, 0);
    for (const amplitude of [0, Number.NaN, -5]) {
      const frames = flowFrames("ttb", route, amplitude);
      for (const frame of frames) {
        expect(frame.x).toBeCloseTo(route.start.x);
        expect(frame.y).toBeCloseTo(route.start.y + (route.end.y - route.start.y) * frame.offset);
      }
    }
  });
});
