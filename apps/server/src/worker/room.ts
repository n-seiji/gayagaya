import {
  COMMENTS_PER_IP_PER_10S,
  COMMENT_POST_INTERVAL_MS,
  IP_JOIN_WINDOW_MS,
  IP_POST_WINDOW_MS,
  IP_SIGN_IN_WINDOW_MS,
  IP_CONNECT_WINDOW_MS,
  JOINS_PER_IP_PER_MINUTE,
  MAX_PARTICIPANT_MESSAGE_CHARS,
  MAX_QUEUED_COMMENTS,
  PARTICIPANT_CONNECTS_PER_IP_PER_MINUTE,
  PARTICIPANT_REJECTION_WINDOW_MS,
  PARTICIPANT_REJECTIONS_BEFORE_CLOSE,
  PARTICIPANT_SOCKET_REPLACED_CLOSE_CODE,
  REACTION_MIN_ACCEPT_INTERVAL_MS,
  REACTION_REQUESTS_PER_IP_PER_10S,
  ROOM_NOT_FOUND_MESSAGE,
  SIGN_IN_CALLBACKS_PER_IP_PER_MINUTE,
  SIGN_IN_STARTS_PER_IP_PER_MINUTE,
  hostMessageSchema,
  participantMessageSchema,
  type CreateCommentInput,
  type CreateRoomRequest,
  type ReactionCounts,
  type RoomAccess,
  type SealedComment,
  type ServerEvent,
  type SessionUser,
} from "@gayagaya/shared";
import { DurableObject } from "cloudflare:workers";
import * as v from "valibot";
import { CommentQueue } from "./commentQueue";
import { errorResponse } from "./http";
import { IntervalLimiter, SlidingWindowLimiter } from "./rateLimit";
import { CONFIG_KEY, accessOf, expiresAtOf, isExpired, type RoomConfig } from "./roomConfig";
import {
  SOCKET_IDENTITY_HEADER,
  parseSocketIdentity,
  socketIdentityOf,
  userTag,
} from "./socketIdentity";
import { timingSafeEqual } from "./tokens";

/** 存在しない、または期限切れのルームに対する応答の理由。 */
type NotFound = Readonly<{ ok: false; reason: "not_found" }>;
/** 同じユーザーが短い間隔で送った。 */
type RateLimited = Readonly<{ ok: false; reason: "rate_limited" }>;
/** 同じ IP の予算 (同じ Wi-Fi の人もまとめて数える) を使い切った。 */
type IpRateLimited = Readonly<{ ok: false; reason: "ip_rate_limited" }>;

export type PostCommentResult =
  | Readonly<{ ok: true; comment: SealedComment }>
  | NotFound
  | RateLimited
  | IpRateLimited;
/** リアクションを通したか。断った理由は参加者へ返信しない (数えるのとテストにだけ使う)。 */
export type RelayReactionsResult = "ok" | "rate_limited" | "ip_rate_limited";
export type AdmitJoinResult =
  | Readonly<{ ok: true; expiresAt: number; access: RoomAccess }>
  | NotFound
  | IpRateLimited;
/** Google ログインの開始・完了に必要なルームの設定。許可ドメインはここ (worker の中) だけで使い、外へは出さない。 */
export type AdmitSignInResult =
  | Readonly<{
      ok: true;
      expiresAt: number;
      access: RoomAccess;
      allowedDomains: readonly string[];
    }>
  | NotFound
  | IpRateLimited;
export type RoomInfoResult = Readonly<{
  expiresAt: number;
  access: RoomAccess;
  publicKey: string;
}>;
export type SignInStep = "start" | "callback";
export type HostKeyResult = "ok" | "denied" | "not_found";

const WS_CLOSE_GOING_AWAY = 1001;
const WS_CLOSE_POLICY_VIOLATION = 1008;

/**
 * 1 ルーム = 1 インスタンスの Durable Object。保存するのは設定 (作成時刻、ホストキーのハッシュ、ホストアプリの公開鍵、参加方法、Google ログインの許可ドメイン) と、
 * ホストアプリが受け取り確認していないコメントだけ。作成から ROOM_TTL_MS 後のアラームで全部消える。
 * 投稿と参加の IP ごとの上限は、この中のメモリだけで数える (休止して忘れても、上限が緩むだけ)。
 * IP の鍵が null (Cloudflare の外) のときは IP ごとの上限を掛けず、ユーザーごとの上限だけ見る。
 */
export class Room extends DurableObject<Env> {
  private readonly queue: CommentQueue;
  private readonly commentLimiter = new IntervalLimiter(COMMENT_POST_INTERVAL_MS);
  private readonly reactionLimiter = new IntervalLimiter(REACTION_MIN_ACCEPT_INTERVAL_MS);
  // ユーザーごとの間隔で断った回数。上限に届いた接続は閉じる。IP の予算で断った分は数えない。
  private readonly reactionRejections = new SlidingWindowLimiter(
    PARTICIPANT_REJECTIONS_BEFORE_CLOSE,
    PARTICIPANT_REJECTION_WINDOW_MS,
  );
  private readonly commentIpLimiter = new SlidingWindowLimiter(
    COMMENTS_PER_IP_PER_10S,
    IP_POST_WINDOW_MS,
  );
  private readonly reactionIpLimiter = new SlidingWindowLimiter(
    REACTION_REQUESTS_PER_IP_PER_10S,
    IP_POST_WINDOW_MS,
  );
  private readonly joinIpLimiter = new SlidingWindowLimiter(
    JOINS_PER_IP_PER_MINUTE,
    IP_JOIN_WINDOW_MS,
  );
  private readonly connectIpLimiter = new SlidingWindowLimiter(
    PARTICIPANT_CONNECTS_PER_IP_PER_MINUTE,
    IP_CONNECT_WINDOW_MS,
  );
  // 開始と完了は、参加とも互いにも別の予算にする。1 人が 3 つの予算を食うと、会場の人数が通らなくなる。
  private readonly signInIpLimiters: Readonly<Record<SignInStep, SlidingWindowLimiter>> = {
    start: new SlidingWindowLimiter(SIGN_IN_STARTS_PER_IP_PER_MINUTE, IP_SIGN_IN_WINDOW_MS),
    callback: new SlidingWindowLimiter(SIGN_IN_CALLBACKS_PER_IP_PER_MINUTE, IP_SIGN_IN_WINDOW_MS),
  };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.queue = new CommentQueue(ctx.storage.sql, MAX_QUEUED_COMMENTS);
  }

  /** 設定を保存し、期限のアラームを仕掛ける。ルーム ID は乱数なので、既にあれば取り違えとして落とす。 */
  async create(hostKeyHash: string, options: CreateRoomRequest): Promise<number> {
    if (this.ctx.storage.kv.get(CONFIG_KEY) !== undefined) {
      throw new Error("room already exists");
    }
    const config: RoomConfig = {
      createdAt: Date.now(),
      hostKeyHash,
      publicKey: options.publicKey,
      access: options.access,
      ...(options.allowedDomains === undefined ? {} : { allowedDomains: options.allowedDomains }),
    };
    this.ctx.storage.transactionSync(() => {
      this.queue.init();
      this.ctx.storage.kv.put(CONFIG_KEY, config);
    });
    await this.ctx.storage.setAlarm(expiresAtOf(config));
    return expiresAtOf(config);
  }

  async getInfo(): Promise<RoomInfoResult | null> {
    const config = this.activeConfig();
    return config?.publicKey === undefined
      ? null
      : { expiresAt: expiresAtOf(config), access: accessOf(config), publicKey: config.publicKey };
  }

  /** 参加してよいかを 1 回の呼び出しで答える。ルームの期限は cookie の期限に使う。 */
  async admitJoin(ipKey: string | null): Promise<AdmitJoinResult> {
    const config = this.activeConfig();
    if (!config) return { ok: false, reason: "not_found" };
    if (ipKey !== null && !this.joinIpLimiter.tryAcquire(ipKey, Date.now())) {
      return { ok: false, reason: "ip_rate_limited" };
    }
    return { ok: true, expiresAt: expiresAtOf(config), access: accessOf(config) };
  }

  /** Google ログインの開始 (`start`) と完了 (`callback`) を通してよいかを、1 回の呼び出しで答える。 */
  async admitSignIn(step: SignInStep, ipKey: string | null): Promise<AdmitSignInResult> {
    const config = this.activeConfig();
    if (!config) return { ok: false, reason: "not_found" };
    if (ipKey !== null && !this.signInIpLimiters[step].tryAcquire(ipKey, Date.now())) {
      return { ok: false, reason: "ip_rate_limited" };
    }
    return {
      ok: true,
      expiresAt: expiresAtOf(config),
      access: accessOf(config),
      allowedDomains: config.allowedDomains ?? [],
    };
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
  async postComment(
    user: SessionUser,
    input: CreateCommentInput,
    ipKey: string | null,
  ): Promise<PostCommentResult> {
    if (!this.activeConfig()) return { ok: false, reason: "not_found" };
    const existing = this.queue.findByClientId(input.clientId);
    if (existing) return { ok: true, comment: existing };

    const now = Date.now();
    // 両方を見てから、両方通ったときだけ記録する。ユーザーの断りが IP の予算を食うと、1 人の連投で
    // 同じ Wi-Fi の人が投稿できなくなる。IP の断りがユーザーの間隔を食うと、断られた直後の再送が
    // 「間隔が短い」と誤って返る。
    if (!this.commentLimiter.isOpen(user.id, now)) return { ok: false, reason: "rate_limited" };
    if (ipKey !== null && !this.commentIpLimiter.isOpen(ipKey, now)) {
      return { ok: false, reason: "ip_rate_limited" };
    }
    this.commentLimiter.record(user.id, now);
    if (ipKey !== null) this.commentIpLimiter.record(ipKey, now);
    const comment = this.queue.enqueue(user, input, now);
    this.broadcast({ type: "comment", comment });
    return { ok: true, comment };
  }

  /**
   * 上限を見て、通ったリアクションをホストの接続だけへ流す。保存はしない。
   * コメントと同じく、両方を見てから、両方通ったときだけ記録する。
   */
  relayReactions(
    userId: string,
    ipKey: string | null,
    counts: ReactionCounts,
  ): RelayReactionsResult {
    const now = Date.now();
    if (!this.reactionLimiter.isOpen(userId, now)) return "rate_limited";
    if (ipKey !== null && !this.reactionIpLimiter.isOpen(ipKey, now)) return "ip_rate_limited";
    this.reactionLimiter.record(userId, now);
    if (ipKey !== null) this.reactionIpLimiter.record(ipKey, now);
    this.broadcast({ type: "reaction", counts });
    return "ok";
  }

  /**
   * WebSocket の入口。誰がつないできたか (`SOCKET_IDENTITY_HEADER`) は Worker が必ず付け直すので、
   * ここでは読むだけ。ヘッダーが無い・読めない接続は受け付けない。
   */
  override async fetch(request: Request): Promise<Response> {
    if (!this.activeConfig()) return errorResponse(404, ROOM_NOT_FOUND_MESSAGE);
    if ((request.headers.get("Upgrade") ?? "").toLowerCase() !== "websocket") {
      return errorResponse(426, "Connect with a WebSocket.");
    }
    const identity = parseSocketIdentity(request.headers.get(SOCKET_IDENTITY_HEADER));
    if (!identity) return errorResponse(400, "The request isn't valid.");

    if (identity.role === "participant") {
      // 記録するのは通したときだけ。断られ続けても、閉め出しは延びない。
      if (
        identity.ipKey !== null &&
        !this.connectIpLimiter.tryAcquire(identity.ipKey, Date.now())
      ) {
        return errorResponse(429, "Too many connections from this network. Wait a minute.");
      }
      this.closeParticipantSockets(identity.userId, PARTICIPANT_SOCKET_REPLACED_CLOSE_CODE);
    }

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(
      server,
      identity.role === "host" ? ["host"] : ["participant", userTag(identity.userId)],
    );
    // 休止から戻っても役割が分かるよう、接続そのものに持たせる。
    server.serializeAttachment(identity);

    if (identity.role === "host") {
      const snapshot: ServerEvent = { type: "snapshot", comments: this.queue.list() };
      server.send(JSON.stringify(snapshot));
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (!this.activeConfig()) {
      ws.close(WS_CLOSE_GOING_AWAY, "room expired");
      return;
    }
    const identity = socketIdentityOf(ws);
    if (!identity) {
      console.warn("役割の分からない接続を閉じます");
      ws.close(WS_CLOSE_POLICY_VIOLATION, "unknown role");
      return;
    }
    if (identity.role === "host") {
      const parsed = typeof message === "string" ? parseHostMessage(message) : undefined;
      if (!parsed) {
        console.warn("ホストから想定外のメッセージを受け取ったので接続を閉じます");
        ws.close(WS_CLOSE_POLICY_VIOLATION, "invalid message");
        return;
      }
      this.queue.ack(parsed.seq);
      return;
    }
    const parsed = typeof message === "string" ? parseParticipantMessage(message) : undefined;
    if (!parsed) {
      ws.close(WS_CLOSE_POLICY_VIOLATION, "invalid message");
      return;
    }
    // 上限を超えた分は、返信せずに捨てる。参加者に理由を返すと、送り続ける相手に応答を作り続けることになる。
    const result = this.relayReactions(identity.userId, identity.ipKey, parsed.counts);
    if (result !== "rate_limited") return;
    const now = Date.now();
    this.reactionRejections.record(identity.userId, now);
    if (!this.reactionRejections.isOpen(identity.userId, now)) {
      console.warn("リアクションを送りすぎる参加者の接続を閉じます");
      ws.close(WS_CLOSE_POLICY_VIOLATION, "too many messages");
    }
  }

  /** その人の参加者の接続を閉じる (退出、別の接続への置き換え)。 */
  closeParticipantSockets(userId: string, code: number = WS_CLOSE_GOING_AWAY): void {
    for (const ws of this.ctx.getWebSockets(userTag(userId))) {
      try {
        ws.close(code, "closed");
      } catch {
        // 既に閉じている接続は閉じ直さなくてよい。
      }
    }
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
    // 公開鍵が無いルームは、本文に封をできない (旧版のアプリが作った)。存在しないものとして扱う。
    return config && config.publicKey !== undefined && !isExpired(config, Date.now())
      ? config
      : null;
  }

  /**
   * ホストの接続だけへ送る。参加者の接続にはコメントの投稿者名も封をした本文も届けない。
   * `getWebSockets()` は休止からの復帰後も Runtime が復元する一覧なので、毎回これを走査する。
   */
  private broadcast(event: ServerEvent): void {
    const payload = JSON.stringify(event);
    for (const ws of this.ctx.getWebSockets("host")) {
      try {
        ws.send(payload);
      } catch (error) {
        // 送れなかったコメントはキューに残り、次の接続の snapshot で届く。
        console.warn("ホストへの送信に失敗しました", error);
      }
    }
  }
}

const parseParticipantMessage = (
  raw: string,
): v.InferOutput<typeof participantMessageSchema> | undefined => {
  if (raw.length > MAX_PARTICIPANT_MESSAGE_CHARS) return undefined;
  try {
    const result = v.safeParse(participantMessageSchema, JSON.parse(raw));
    return result.success ? result.output : undefined;
  } catch {
    return undefined;
  }
};

const parseHostMessage = (raw: string): v.InferOutput<typeof hostMessageSchema> | undefined => {
  try {
    const result = v.safeParse(hostMessageSchema, JSON.parse(raw));
    return result.success ? result.output : undefined;
  } catch {
    return undefined;
  }
};
