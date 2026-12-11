import { describe, expect, it } from "vitest";
import { IntervalLimiter, SlidingWindowLimiter } from "./rateLimit";

describe("IntervalLimiter", () => {
  it("同じキーは間隔があくまで通さず、別のキーには影響しない", () => {
    const limiter = new IntervalLimiter(1000);
    expect(limiter.tryAcquire("a", 0)).toBe(true);
    expect(limiter.tryAcquire("a", 999)).toBe(false);
    expect(limiter.tryAcquire("b", 999)).toBe(true);
    expect(limiter.tryAcquire("a", 1000)).toBe(true);
  });

  it("間隔より短い送信間隔のずれ (±300ms) は、間隔が送信間隔の半分なら全部通す", () => {
    const limiter = new IntervalLimiter(500);
    let at = 0;
    for (const gap of [0, 700, 1300, 800, 1200]) {
      at += gap;
      expect(limiter.tryAcquire("a", at)).toBe(true);
    }
  });

  it("拒否したリクエストは間隔の起点にならない", () => {
    const limiter = new IntervalLimiter(1000);
    limiter.tryAcquire("a", 0);
    limiter.tryAcquire("a", 900);
    expect(limiter.tryAcquire("a", 1000)).toBe(true);
  });
});

describe("SlidingWindowLimiter", () => {
  it("窓の中では上限の件数まで通し、窓から出た分から空く (端は窓の長さちょうどで空く)", () => {
    const limiter = new SlidingWindowLimiter(2, 1000);
    expect(limiter.tryAcquire("a", 0)).toBe(true);
    expect(limiter.tryAcquire("a", 500)).toBe(true);
    expect(limiter.tryAcquire("a", 999)).toBe(false);
    expect(limiter.tryAcquire("a", 1000)).toBe(true);
    expect(limiter.tryAcquire("a", 1000)).toBe(false);
    expect(limiter.tryAcquire("a", 1500)).toBe(true);
  });

  it("別のキーには影響しない", () => {
    const limiter = new SlidingWindowLimiter(1, 1000);
    expect(limiter.tryAcquire("a", 0)).toBe(true);
    expect(limiter.tryAcquire("b", 0)).toBe(true);
    expect(limiter.tryAcquire("a", 1)).toBe(false);
  });

  it("拒否したリクエストは窓に記録しないので、送り続けても閉め出しは延びない", () => {
    const limiter = new SlidingWindowLimiter(1, 1000);
    limiter.tryAcquire("a", 0);
    for (let at = 100; at < 1000; at += 100) expect(limiter.tryAcquire("a", at)).toBe(false);
    expect(limiter.tryAcquire("a", 1000)).toBe(true);
  });
});

describe("isOpen と record", () => {
  it("IntervalLimiter: 見るだけでは記録せず、record したときだけ間隔の起点になる", () => {
    const limiter = new IntervalLimiter(1000);
    expect(limiter.isOpen("a", 0)).toBe(true);
    expect(limiter.isOpen("a", 0)).toBe(true);
    limiter.record("a", 0);
    expect(limiter.isOpen("a", 999)).toBe(false);
    expect(limiter.isOpen("a", 1000)).toBe(true);
  });

  it("SlidingWindowLimiter: 見るだけでは数えず、record した分だけ窓を埋める", () => {
    const limiter = new SlidingWindowLimiter(1, 1000);
    expect(limiter.isOpen("a", 0)).toBe(true);
    expect(limiter.isOpen("a", 0)).toBe(true);
    limiter.record("a", 0);
    expect(limiter.isOpen("a", 500)).toBe(false);
    expect(limiter.isOpen("a", 1000)).toBe(true);
  });
});
