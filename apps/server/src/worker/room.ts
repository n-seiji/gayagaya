import {
  COMMENT_POST_INTERVAL_MS,
  MAX_QUEUED_COMMENTS,
  REACTION_POST_INTERVAL_MS,
  hostMessageSchema,
  type Comment,
  type CreateCommentInput,
  type ReactionCounts,
  type ServerEvent,
  type SessionUser,
} from "@gayagaya/shared";
import { DurableObject } from "cloudflare:workers";
import * as v from "valibot";
import { CommentQueue } from "./commentQueue";
import { ROOM_NOT_FOUND_MESSAGE, errorResponse } from "./http";
import { IntervalLimiter } from "./rateLimit";
import { CONFIG_KEY, expiresAtOf, isExpired, type RoomConfig } from "./roomConfig";
import { timingSafeEqual } from "./tokens";

/** 存在しない、または期限切れのルームに対する応答の理由。 */
type NotFound = Readonly<{ ok: false; reason: "not_found" }>;
type RateLimited = Readonly<{ ok: false; reason: "rate_limited" }>;

export type PostCommentResult = Readonly<{ ok: true; comment: Comment }> | NotFound | RateLimited;
export type PostReactionsResult = Readonly<{ ok: true }> | NotFound | RateLimited;
export type HostKeyResult = "ok" | "denied" | "not_found";

const WS_CLOSE_GOING_AWAY = 1001;
const WS_CLOSE_POLICY_VIOLATION = 1008;

/**
 * 1 ルーム = 1 インスタンスの Durable Object。保存するのは設定 (作成時刻とホストキーのハッシュ) と、
 * ホストアプリが受け取り確認していないコメントだけ。作成から ROOM_TTL_MS 後のアラームで全部消える。
 */
export class Room extends DurableObject<Env> {
  private readonly queue: CommentQueue;
  private readonly commentLimiter = new IntervalLimiter(COMMENT_POST_INTERVAL_MS);
  private readonly reactionLimiter = new IntervalLimiter(REACTION_POST_INTERVAL_MS);

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.queue = new CommentQueue(ctx.storage.sql, MAX_QUEUED_COMMENTS);
  }

  /** 設定を保存し、期限のアラームを仕掛ける。ルーム ID は乱数なので、既にあれば取り違えとして落とす。 */
  async create(hostKeyHash: string): Promise<number> {
    if (this.ctx.storage.kv.get(CONFIG_KEY) !== undefined) {
      throw new Error("room already exists");
    }
    const config: RoomConfig = { createdAt: Date.now(), hostKeyHash };
    this.ctx.storage.transactionSync(() => {
      this.queue.init();
      this.ctx.storage.kv.put(CONFIG_KEY, config);
    });
    await this.ctx.storage.setAlarm(expiresAtOf(config));
    return expiresAtOf(config);
  }

  async getInfo(): Promise<Readonly<{ expiresAt: number }> | null> {
    const config = this.activeConfig();
    return config ? { expiresAt: expiresAtOf(config) } : null;
  }

  async verifyHostKey(hostKeyHash: string): Promise<HostKeyResult> {
    const config = this.activeConfig();
    if (!config) return "not_found";
    return (await timingSafeEqual(hostKeyHash, config.hostKeyHash)) ? "ok" : "denied";
  }

  /**
   * コメントを預かって接続中のホストへ送る。預かり中の clientId の再送は保存済みを返すだけで配信しない。
   * ack で消えた後の再送は新しいコメントになる (ホストが受け取り済みなので二重表示になりうるが、許容する)。
   */
  async postComment(user: SessionUser, input: CreateCommentInput): Promise<PostCommentResult> {
    if (!this.activeConfig()) return { ok: false, reason: "not_found" };
    const existing = this.queue.findByClientId(input.clientId);
    if (existing) return { ok: true, comment: existing };

    const now = Date.now();
    if (!this.commentLimiter.tryAcquire(user.id, now)) {
      return { ok: false, reason: "rate_limited" };
    }
    const comment = this.queue.enqueue(user, input, now);
    this.broadcast({ type: "comment", comment });
    return { ok: true, comment };
  }

  /** リアクションは保存せず、接続中のホストへ転送するだけ。 */
  async postReactions(user: SessionUser, counts: ReactionCounts): Promise<PostReactionsResult> {
    if (!this.activeConfig()) return { ok: false, reason: "not_found" };
    if (!this.reactionLimiter.tryAcquire(user.id, Date.now())) {
      return { ok: false, reason: "rate_limited" };
    }
    this.broadcast({ type: "reaction", counts });
    return { ok: true };
  }

  override async fetch(request: Request): Promise<Response> {
    if (!this.activeConfig()) return errorResponse(404, ROOM_NOT_FOUND_MESSAGE);
    if ((request.headers.get("Upgrade") ?? "").toLowerCase() !== "websocket") {
      return errorResponse(426, "WebSocket で接続してください");
    }
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);

    const snapshot: ServerEvent = { type: "snapshot", comments: this.queue.list() };
    server.send(JSON.stringify(snapshot));
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (!this.activeConfig()) {
      ws.close(WS_CLOSE_GOING_AWAY, "room expired");
      return;
    }
    const parsed = typeof message === "string" ? parseHostMessage(message) : undefined;
    if (!parsed) {
      console.warn("ホストから想定外のメッセージを受け取ったので接続を閉じます");
      ws.close(WS_CLOSE_POLICY_VIOLATION, "invalid message");
      return;
    }
    this.queue.ack(parsed.seq);
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // 相手が先に閉じていれば、閉じ直しは失敗する。それで構わない。
    }
  }

  /** 期限。接続を閉じ、預かっているものを含めて全部消す。 */
  override async alarm(): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(WS_CLOSE_GOING_AWAY, "room expired");
      } catch {
        // 既に閉じている接続は閉じ直さなくてよい。
      }
    }
    await this.ctx.storage.deleteAll();
  }

  private activeConfig(): RoomConfig | null {
    const config = this.ctx.storage.kv.get<RoomConfig>(CONFIG_KEY);
    return config && !isExpired(config, Date.now()) ? config : null;
  }

  /** `getWebSockets()` は休止からの復帰後も Runtime が復元する一覧なので、毎回これを走査する。 */
  private broadcast(event: ServerEvent): void {
    const payload = JSON.stringify(event);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(payload);
      } catch (error) {
        // 送れなかったコメントはキューに残り、次の接続の snapshot で届く。
        console.warn("ホストへの送信に失敗しました", error);
      }
    }
  }
}

const parseHostMessage = (raw: string): v.InferOutput<typeof hostMessageSchema> | undefined => {
  try {
    const result = v.safeParse(hostMessageSchema, JSON.parse(raw));
    return result.success ? result.output : undefined;
  } catch {
    return undefined;
  }
};
