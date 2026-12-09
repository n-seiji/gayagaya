/** 古い記録を掃除し始める件数。参加者の少ないルームでは掃除は走らない。 */
const PRUNE_THRESHOLD = 500;

/**
 * キーごとに「前回から一定時間あける」制限。メモリだけで持ち、ストレージには書かない
 * (Durable Object が休止して忘れても、1 秒ぶんの制限が緩むだけで困らない)。
 */
export class IntervalLimiter {
  private readonly lastAt = new Map<string, number>();

  constructor(private readonly intervalMs: number) {}

  /** 通してよいかを、記録せずに答える。複数の制限を見てから、全部通ったときだけ `record` するために分けてある。 */
  isOpen(key: string, now: number): boolean {
    const last = this.lastAt.get(key);
    return last === undefined || now - last >= this.intervalMs;
  }

  record(key: string, now: number): void {
    this.lastAt.set(key, now);
    if (this.lastAt.size > PRUNE_THRESHOLD) this.prune(now);
  }

  /** 通してよければ今の時刻を記録して true、間隔が短ければ記録せず false。 */
  tryAcquire(key: string, now: number): boolean {
    if (!this.isOpen(key, now)) return false;
    this.record(key, now);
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

  private live(key: string, now: number): readonly number[] {
    return (this.hits.get(key) ?? []).filter((at) => now - at < this.windowMs);
  }

  /** 窓に空きがあるかを、記録せずに答える。 */
  isOpen(key: string, now: number): boolean {
    return this.live(key, now).length < this.limit;
  }

  record(key: string, now: number): void {
    this.hits.set(key, [...this.live(key, now), now]);
    if (this.hits.size > PRUNE_THRESHOLD) this.prune(now);
  }

  /** 窓に空きがあれば今の時刻を記録して true、無ければ記録せず false。 */
  tryAcquire(key: string, now: number): boolean {
    if (!this.isOpen(key, now)) return false;
    this.record(key, now);
    return true;
  }

  private prune(now: number): void {
    for (const [key, stamps] of this.hits) {
      if (now - (stamps.at(-1) ?? 0) >= this.windowMs) this.hits.delete(key);
    }
  }
}
