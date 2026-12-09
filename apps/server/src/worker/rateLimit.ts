/** 古い記録を掃除し始める件数。参加者の少ないルームでは掃除は走らない。 */
const PRUNE_THRESHOLD = 500;

/**
 * キーごとに「前回から一定時間あける」制限。メモリだけで持ち、ストレージには書かない
 * (Durable Object が休止して忘れても、1 秒ぶんの制限が緩むだけで困らない)。
 */
export class IntervalLimiter {
  private readonly lastAt = new Map<string, number>();

  constructor(private readonly intervalMs: number) {}

  /** 通してよければ今の時刻を記録して true、間隔が短ければ記録せず false。 */
  tryAcquire(key: string, now: number): boolean {
    const last = this.lastAt.get(key);
    if (last !== undefined && now - last < this.intervalMs) return false;
    this.lastAt.set(key, now);
    if (this.lastAt.size > PRUNE_THRESHOLD) this.prune(now);
    return true;
  }

  private prune(now: number): void {
    for (const [key, at] of this.lastAt) {
      if (now - at >= this.intervalMs) this.lastAt.delete(key);
    }
  }
}

/**
 * キーごとに「窓の中で N 回まで」の制限。通した時刻をすべて覚える正確な窓で、メモリだけに置く。
 * 断ったリクエストは記録しない。送り続けられても閉め出しが延びず、別の人の枠も食わない。
 */
export class SlidingWindowLimiter {
  private readonly hits = new Map<string, readonly number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** 窓に空きがあれば今の時刻を記録して true、無ければ記録せず false。 */
  tryAcquire(key: string, now: number): boolean {
    const live = (this.hits.get(key) ?? []).filter((at) => now - at < this.windowMs);
    if (live.length >= this.limit) return false;
    this.hits.set(key, [...live, now]);
    if (this.hits.size > PRUNE_THRESHOLD) this.prune(now);
    return true;
  }

  private prune(now: number): void {
    for (const [key, stamps] of this.hits) {
      if (now - (stamps.at(-1) ?? 0) >= this.windowMs) this.hits.delete(key);
    }
  }
}
