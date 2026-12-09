import { ROOM_CREATIONS_PER_IP, ROOM_CREATION_WINDOW_MS } from "@gayagaya/shared";
import { DurableObject } from "cloudflare:workers";

/** 窓の中のルーム作成時刻 (ミリ秒) を、古い順に並べて置く KV のキー。 */
export const CREATIONS_KEY = "creations";

export type SlotResult = Readonly<{ ok: true; at: number }> | Readonly<{ ok: false }>;

/**
 * 1 つの IP (の鍵) につき 1 インスタンスの Durable Object。ルームの作成時刻だけを持つ。
 * 全 IP を 1 つの Durable Object に集める案は採らなかった: 全ルームの作成が 1 つのオブジェクトに並び、
 * 1 秒あたりの処理の上限に当たる一点になる。IP ごとに分ければ、混み合うのは同じ IP のときだけ。
 *
 * 調べて、記録し、返すまでを `await` を挟まず同期で行うので、同時の 2 リクエストが上限をまたいで通ることはない。
 * アラームは窓の終わりに 1 回だけ。鳴ったら期限切れを捨て、残りがあればその期限に掛け直し、無ければ全部消す。
 * 全部消すだけにすると、窓の途中で作った分まで忘れて、上限が緩んでしまう。
 */
export class Limiter extends DurableObject<Env> {
  /** 窓の中に空きがあれば作成を記録して枠を渡す。無ければ断る。 */
  async acquireRoomCreation(): Promise<SlotResult> {
    const now = Date.now();
    const recent = this.recentCreations(now);
    if (recent.length >= ROOM_CREATIONS_PER_IP) return { ok: false };
    this.ctx.storage.kv.put(CREATIONS_KEY, [...recent, now]);
    if (recent.length === 0) await this.ctx.storage.setAlarm(now + ROOM_CREATION_WINDOW_MS);
    return { ok: true, at: now };
  }

  /** ルームを作れなかったとき、その作成の記録を取り消す。 */
  async releaseRoomCreation(at: number): Promise<void> {
    const recent = this.recentCreations(Date.now());
    const index = recent.indexOf(at);
    if (index === -1) return;
    this.ctx.storage.kv.put(
      CREATIONS_KEY,
      recent.filter((_, i) => i !== index),
    );
  }

  override async alarm(): Promise<void> {
    const recent = this.recentCreations(Date.now());
    if (recent.length === 0) {
      await this.ctx.storage.deleteAll();
      return;
    }
    this.ctx.storage.kv.put(CREATIONS_KEY, recent);
    await this.ctx.storage.setAlarm(Math.min(...recent) + ROOM_CREATION_WINDOW_MS);
  }

  /** アラームが遅れても数えないよう、窓から出た記録は読むたびに除く。 */
  private recentCreations(now: number): readonly number[] {
    const stored = this.ctx.storage.kv.get<readonly number[]>(CREATIONS_KEY) ?? [];
    return stored.filter((at) => now - at < ROOM_CREATION_WINDOW_MS);
  }
}
