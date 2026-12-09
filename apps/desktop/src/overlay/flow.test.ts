import { DIRECTIONS, type Direction } from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import { computeFlowRoute, flowFrames, wobbleFor, type FlowPosition } from "./flow";
import { laneGridFor, laneRequestFor } from "./lanes";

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
  wobblePx = 0,
): ReturnType<typeof computeFlowRoute> =>
  computeFlowRoute({
    wobblePx,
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
      const { count } = laneGridFor(direction, screen.width, screen.height);
      expect(count).toBeGreaterThan(0);
      const route = routeFor(direction, screen, text, count * 10 + 3);
      expect(isOutside(route.start, text, screen)).toBe(true);
      expect(passesThroughScreen(route.start, route.end, text, screen)).toBe(true);
    }
  });
});

describe("縦の列の揺れ", () => {
  it("揺れても、どの列でも全フレームの x が画面の左右の端に収まる", () => {
    const screen = { width: 1000, height: 800 };
    const text = { width: 200, height: 40 };
    const wobblePx = 24;
    for (const direction of ["ttb", "btt"] as const) {
      const { count } = laneGridFor(direction, screen.width, screen.height);
      for (let lane = 0; lane < count; lane += 1) {
        const route = routeFor(direction, screen, text, lane, wobblePx);
        for (const frame of flowFrames(direction, route, wobblePx)) {
          expect(frame.x).toBeGreaterThanOrEqual(-1e-9);
          expect(frame.x).toBeLessThanOrEqual(screen.width - text.width + 1e-9);
        }
      }
    }
  });
});

describe("縦の列の間隔", () => {
  it("端の列も真ん中の列も、隣の列との間隔が刻みと同じで、1 列に収まる文字は重ならない", () => {
    const screen = { width: 1000, height: 800 };
    const text = { width: 40, height: 40 };
    const wobblePx = wobbleFor(text.height);
    for (const direction of ["ttb", "btt"] as const) {
      const { count, pitch } = laneGridFor(direction, screen.width, screen.height);
      const xs = Array.from(
        { length: count },
        (_, lane) => routeFor(direction, screen, text, lane, wobblePx).start.x,
      );
      for (let lane = 1; lane < count; lane += 1) {
        expect((xs[lane] as number) - (xs[lane - 1] as number)).toBe(pitch);
      }
      for (const x of xs) {
        expect(x).toBeGreaterThanOrEqual(wobblePx);
        expect(x + text.width).toBeLessThanOrEqual(screen.width - wobblePx);
      }
    }
  });
});

describe("レーンの位置", () => {
  it("最後のレーンに置いたコメントも、下端・右端が画面からはみ出さない", () => {
    const tall = { width: 400, height: 62 };
    for (const { screen } of SCREENS_AND_TEXTS) {
      for (const direction of ["rtl", "ltr", "ttb", "btt"] as const) {
        const { count } = laneGridFor(direction, screen.width, screen.height);
        const { span } = laneRequestFor(direction, {
          screenWidth: screen.width,
          screenHeight: screen.height,
          textWidth: tall.width,
          textHeight: tall.height,
          durationMs: 6000,
        });
        const lastLane = count - span;
        const { start } = routeFor(direction, screen, tall, lastLane);
        if (direction === "rtl" || direction === "ltr") {
          expect(start.y + tall.height).toBeLessThanOrEqual(screen.height);
        } else {
          expect(start.x + tall.width).toBeLessThanOrEqual(screen.width);
        }
      }
    }
  });

  it("横のレーンはコメントの大きさでなくレーン番号で位置が決まる", () => {
    const { screen } = SCREENS_AND_TEXTS[0] as { screen: Size };
    const small = routeFor("rtl", screen, { width: 100, height: 34 }, 3).start.y;
    const big = routeFor("rtl", screen, { width: 300, height: 62 }, 3).start.y;
    expect(big).toBe(small);
  });
});

describe("flowFrames", () => {
  const { screen, text } = SCREENS_AND_TEXTS[0] as { screen: Size; text: Size };

  it("まっすぐの向きは直線のまま", () => {
    const route = routeFor("rtl", screen, text, 0);
    for (const frame of flowFrames("rtl", route, 24)) expect(frame.y).toBe(route.start.y);
  });

  it("カーブとジグザグは進行方向と直角にだけ、振幅の範囲でずれる", () => {
    const amplitude = 20;
    // ttb は真下、btt は真上へ進むので、ずれは横 (x) だけに出る。
    for (const direction of ["ttb", "btt"] as const) {
      const route = routeFor(direction, screen, text, 0);
      const frames = flowFrames(direction, route, amplitude);
      const shifts = frames.map((frame) => frame.x - route.start.x);
      for (const frame of frames) {
        expect(frame.y).toBeCloseTo(route.start.y + (route.end.y - route.start.y) * frame.offset);
      }
      for (const shift of shifts) expect(Math.abs(shift)).toBeLessThanOrEqual(amplitude + 1e-9);
      expect(Math.max(...shifts.map(Math.abs))).toBeGreaterThan(amplitude * 0.9);
      expect(frames.length).toBeGreaterThan(8);
    }
  });

  it("どの向きでも offset は増える一方で、最初と最後は開始位置と終了位置に一致する", () => {
    for (const direction of DIRECTIONS) {
      const route = routeFor(direction, screen, text, 1);
      const frames = flowFrames(direction, route, 20);
      frames
        .slice(1)
        .forEach((frame, i) => expect(frame.offset).toBeGreaterThan(frames[i]!.offset));
      expect(frames[0]?.x).toBeCloseTo(route.start.x);
      expect(frames[0]?.y).toBeCloseTo(route.start.y);
      expect(frames.at(-1)?.x).toBeCloseTo(route.end.x);
      expect(frames.at(-1)?.y).toBeCloseTo(route.end.y);
    }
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
