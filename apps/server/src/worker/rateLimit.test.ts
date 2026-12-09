import { describe, expect, it } from "vitest";
import { IntervalLimiter } from "./rateLimit";

describe("IntervalLimiter", () => {
  it("同じキーは間隔があくまで通さず、別のキーには影響しない", () => {
    const limiter = new IntervalLimiter(1000);
    expect(limiter.tryAcquire("a", 0)).toBe(true);
    expect(limiter.tryAcquire("a", 999)).toBe(false);
    expect(limiter.tryAcquire("b", 999)).toBe(true);
    expect(limiter.tryAcquire("a", 1000)).toBe(true);
  });

  it("拒否したリクエストは間隔の起点にならない", () => {
    const limiter = new IntervalLimiter(1000);
    limiter.tryAcquire("a", 0);
    limiter.tryAcquire("a", 900);
    expect(limiter.tryAcquire("a", 1000)).toBe(true);
  });
});
