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
