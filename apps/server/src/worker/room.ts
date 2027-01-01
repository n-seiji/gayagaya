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
  QUIZ_MAX_CHOICES,
  QUIZ_OPEN_MIN_INTERVAL_MS,
  REACTION_MIN_ACCEPT_INTERVAL_MS,
  REACTION_REQUESTS_PER_IP_PER_10S,
  SIGN_IN_CALLBACKS_PER_IP_PER_MINUTE,
  SIGN_IN_STARTS_PER_IP_PER_MINUTE,
  hostMessageSchema,
  participantMessageSchema,
  type CreateCommentInput,
  type ParticipantEvent,
  QUIZ_MAX_ANSWERS_PER_QUIZ,
  quizChoicesFor,
  type QuizChoice,
  type CreateRoomRequest,
  type ReactionCounts,
  type RoomAccess,
  type SealedComment,
  type ServerEvent,
  type SessionUser,
  WS_PING,
  WS_PONG,
} from "@gayagaya/shared";
import { DurableObject } from "cloudflare:workers";
import * as v from "valibot";
import { CommentQueue } from "./commentQueue";
import { errorResponse, roomNotFound } from "./http";
import { IntervalLimiter, SlidingWindowLimiter } from "./rateLimit";
import { QUIZ_KEY, remainingMs, storedQuiz, type OpenQuiz, type StoredQuiz } from "./quizState";
import { CONFIG_KEY, accessOf, expiresAtOf, isExpired, type RoomConfig } from "./roomConfig";
import {
  SOCKET_IDENTITY_HEADER,
  parseSocketIdentity,
  socketIdentityOf,
  userTag,
  type SocketIdentity,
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
 * ホストアプリが受け取り確認していないコメント、開いているクイズの出題 (ID・開始・締め切りだけ) だけ。作成から ROOM_TTL_MS 後のアラームで全部消える。
 * 投稿と参加の IP ごとの上限は、この中のメモリだけで数える (休止して忘れても、上限が緩むだけ)。
 * IP の鍵が null (Cloudflare の外) のときは IP ごとの上限を掛けず、ユーザーごとの上限だけ見る。
 */
export class Room extends DurableObject<Env> {
  private readonly queue: CommentQueue;
  private readonly commentLimiter = new IntervalLimiter(COMMENT_POST_INTERVAL_MS);
  private readonly reactionLimiter = new IntervalLimiter(REACTION_MIN_ACCEPT_INTERVAL_MS);
  // ユーザーごとの間隔で断った回数と、捨てたクイズの答えの回数。上限に届いた接続は閉じる。IP の予算で断った分は数えない。
  // 正しいページは 1 つの出題に 1 通しか答えを送らないので、捨てられる答えが続くのは連投だけ。
  private readonly participantRejections = new SlidingWindowLimiter(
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

  // 開いている出題。undefined は、この起動でまだストレージを読んでいない (休止から戻った直後)。
  private quiz: OpenQuiz | null | undefined;
  // 今の出題で答えた人の、いまの選択肢。休止で消えても、答えを受け付けた接続の attachment に残っているので、同じ選択肢の重ね送りは止められる。
  private readonly quizAnswers = new Map<string, QuizChoice>();
  // 今の出題で受け付けた答えの数 (選び直しを含む)。休止で忘れると、上限が 1 度緩むだけ。
  private readonly quizAnswerCounts = new Map<string, number>();
  // 最後に受け付けた open の時刻。出題を閉じると記録は消えるので、メモリにも持つ。休止で忘れても、緩むのは 1 度の間隔だけ。
  private lastQuizOpenedAt = Number.NEGATIVE_INFINITY;
  // ホストへ最後に知らせた参加者の数。同じ数を重ねて送らないためだけに持つ。休止で忘れても、1 度余分に送るだけ。
  private lastNotifiedParticipantCount: number | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.queue = new CommentQueue(ctx.storage.sql, MAX_QUEUED_COMMENTS);
    // 休止中の Durable Object を起こさずに ping へ答える。アラームでサーバーから ping する案は、起こすので採らない。
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(WS_PING, WS_PONG));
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
    if (!this.activeConfig()) return roomNotFound();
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
    }

    // 置き換える前の接続から、今の出題の答えを引き継ぐ (再読み込みで答え直せないように)。
    const quiz = this.openQuiz(Date.now());
    const answered =
      identity.role === "participant" && quiz ? this.answeredBeforeReplacing(identity, quiz) : null;
    if (identity.role === "participant") {
      this.closeParticipantSockets(identity.userId, PARTICIPANT_SOCKET_REPLACED_CLOSE_CODE);
    }

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(
      server,
      identity.role === "host" ? ["host"] : ["participant", userTag(identity.userId)],
    );
    // 休止から戻っても役割が分かるよう、接続そのものに持たせる。
    server.serializeAttachment(
      identity.role === "participant" && quiz && answered
        ? { ...identity, quizAnswer: { quizId: quiz.id, choice: answered } }
        : identity,
    );
    if (identity.role === "participant" && quiz) {
      if (answered) this.quizAnswers.set(identity.userId, answered);
      server.send(JSON.stringify(quizOpenEvent(quiz, Date.now(), answered)));
    }

    if (identity.role === "host") {
      const snapshot: ServerEvent = { type: "snapshot", comments: this.queue.list() };
      server.send(JSON.stringify(snapshot));
      const count = this.participantCount();
      // 新しいホストにはいま知らせたので、あとの出入りで同じ数を重ねて送らない。
      this.lastNotifiedParticipantCount = count;
      server.send(JSON.stringify({ type: "participants", count } satisfies ServerEvent));
    } else {
      this.notifyParticipantCount();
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
      if (parsed.type === "ack") this.queue.ack(parsed.seq);
      else if (parsed.type === "quiz-open")
        this.startQuiz(
          ws,
          parsed.quizId,
          parsed.durationMs,
          parsed.choiceCount ?? QUIZ_MAX_CHOICES,
        );
      else this.finishQuiz(parsed.quizId, parsed.correct, parsed.results);
      return;
    }
    const parsed = typeof message === "string" ? parseParticipantMessage(message) : undefined;
    if (!parsed) {
      ws.close(WS_CLOSE_POLICY_VIOLATION, "invalid message");
      return;
    }
    // 上限を超えた分は、返信せずに捨てる。参加者に理由を返すと、送り続ける相手に応答を作り続けることになる。
    const rejected =
      parsed.type === "quiz-answer"
        ? !this.acceptQuizAnswer(ws, identity, parsed.quizId, parsed.choice)
        : this.relayReactions(identity.userId, identity.ipKey, parsed.counts) === "rate_limited";
    if (!rejected) return;
    const now = Date.now();
    this.participantRejections.record(identity.userId, now);
    if (!this.participantRejections.isOpen(identity.userId, now)) {
      console.warn("リアクションやクイズの答えを送りすぎる参加者の接続を閉じます");
      ws.close(WS_CLOSE_POLICY_VIOLATION, "too many messages");
    }
  }

  /**
   * 出題を開く。開始時刻と締め切りはサーバーの時計で決め、ストレージへ 1 回だけ書く (答えは書かない)。
   * 開いている出題があっても置き換える: ホストアプリが唯一の正で、落ちて再起動した後に古い出題が残って出題できなくなるのを避ける。
   * 締め切りは、答えを受け付けるときの時刻比較で守る。ホストが close を送らなくても、締め切りを過ぎた答えは通らない。
   * 前の open から `QUIZ_OPEN_MIN_INTERVAL_MS` 経たないうちの open は捨てる (接続は閉じない。閉じると、ホストアプリが再接続を繰り返す)。
   * どちらの場合も、送ってきた接続にだけ `quiz-open-result` を返す。受理したときは、参加者へ配る前に返す。
   */
  private startQuiz(ws: WebSocket, quizId: string, durationMs: number, choiceCount: number): void {
    const openedAt = Date.now();
    // 開いている出題があれば、その記録の時刻 (休止から戻っても残る) を使い、無ければメモリの値を使う。
    const previous = this.currentQuiz()?.openedAt ?? this.lastQuizOpenedAt;
    if (openedAt - previous < QUIZ_OPEN_MIN_INTERVAL_MS) {
      ws.send(
        JSON.stringify({ type: "quiz-open-result", quizId, accepted: false } satisfies ServerEvent),
      );
      return;
    }
    this.lastQuizOpenedAt = openedAt;
    const quiz: OpenQuiz = { id: quizId, openedAt, closesAt: openedAt + durationMs, choiceCount };
    this.ctx.storage.kv.put(QUIZ_KEY, quiz);
    this.quiz = quiz;
    this.quizAnswers.clear();
    this.quizAnswerCounts.clear();
    ws.send(
      JSON.stringify({ type: "quiz-open-result", quizId, accepted: true } satisfies ServerEvent),
    );
    this.sendToParticipants(() => quizOpenEvent(quiz, openedAt, null));
  }

  /**
   * 出題を締め、参加者それぞれにその人の結果だけを送る。出題 ID が合わなければ何もしない
   * (遅れて届いた古い close が、次の出題を閉じないように)。締め切りを過ぎていても、close は受け付ける。
   * 正解が選択肢の数の範囲の外 (2 択の C など) なら、ID の違いと同じに無視する (出題は開いたまま。接続も閉じない)。
   */
  private finishQuiz(
    quizId: string,
    correct: QuizChoice,
    results: readonly { userId: string; rank: number; streak: number }[],
  ): void {
    const quiz = this.currentQuiz();
    if (!quiz || quiz.id !== quizId) return;
    if (!quizChoicesFor(quiz.choiceCount).includes(correct)) {
      console.warn("選択肢の数の範囲の外の正解で締められたので無視します");
      return;
    }
    const byUser = new Map(results.map((entry) => [entry.userId, entry]));
    this.sendToParticipants((identity) => {
      const entry = byUser.get(identity.userId);
      return {
        type: "quiz-result",
        quizId,
        correct,
        you: entry ? { rank: entry.rank, streak: entry.streak } : null,
      };
    });
    this.ctx.storage.kv.delete(QUIZ_KEY);
    this.quiz = null;
    this.quizAnswers.clear();
    this.quizAnswerCounts.clear();
  }

  /**
   * 参加者の答えを受け付けてホストへ流す。受け付けなかったら false (理由は返さない)。
   * 締め切りまでは選び直せて、最後の答えが残る。選び直すたびに、新しい経過時間をつけてホストへ流す。
   * 今と同じ選択肢は何もせず true を返す: 正しいページの二度押しで、拒否の上限に近づけないため。
   * 出題 ID が違う、締め切り後、選び直しの上限超え、は黙って捨てる。判断はメモリの比較だけで、ストレージには触れない。
   */
  private acceptQuizAnswer(
    ws: WebSocket,
    identity: ParticipantIdentity,
    quizId: string,
    choice: QuizChoice,
  ): boolean {
    const now = Date.now();
    const quiz = this.openQuiz(now);
    if (!quiz || quiz.id !== quizId) return false;
    if (!quizChoicesFor(quiz.choiceCount).includes(choice)) return false;
    if (this.answeredChoice(identity, quiz) === choice) return true;
    const count = this.quizAnswerCounts.get(identity.userId) ?? 0;
    if (count >= QUIZ_MAX_ANSWERS_PER_QUIZ) return false;
    this.quizAnswerCounts.set(identity.userId, count + 1);
    this.quizAnswers.set(identity.userId, choice);
    // 休止して Map を忘れても、この接続が「答え済み」を覚えている。
    ws.serializeAttachment({ ...identity, quizAnswer: { quizId, choice } });
    this.broadcast({
      type: "quiz-answer",
      quizId,
      choice,
      user: { id: identity.userId, name: identity.name ?? "" },
      elapsedMs: now - quiz.openedAt,
    });
    return true;
  }

  /** 保存してある出題 (締め切りを過ぎていても返す)。休止から戻った直後に 1 回だけ読む。 */
  private currentQuiz(): OpenQuiz | null {
    this.quiz ??= storedQuiz(this.ctx.storage.kv.get<StoredQuiz>(QUIZ_KEY));
    return this.quiz;
  }

  /** 答えを受け付けてよい出題。締め切りを過ぎたら無いものとして扱う。 */
  private openQuiz(now: number): OpenQuiz | null {
    const quiz = this.currentQuiz();
    return quiz && now < quiz.closesAt ? quiz : null;
  }

  /** 置き換える前の接続 (まだ閉じていなければ) の attachment も見る。休止で Map が消えていても、答え済みを引き継げる。 */
  private answeredBeforeReplacing(
    identity: ParticipantIdentity,
    quiz: OpenQuiz,
  ): QuizChoice | null {
    const remembered = this.answeredChoice(identity, quiz);
    if (remembered) return remembered;
    for (const ws of this.ctx.getWebSockets(userTag(identity.userId))) {
      const previous = socketIdentityOf(ws);
      if (previous?.role === "participant" && previous.quizAnswer?.quizId === quiz.id) {
        return previous.quizAnswer.choice;
      }
    }
    return null;
  }

  private answeredChoice(identity: ParticipantIdentity, quiz: OpenQuiz): QuizChoice | null {
    const remembered = this.quizAnswers.get(identity.userId);
    if (remembered) return remembered;
    // 休止から戻ると Map は空なので、接続の attachment を見る。
    return identity.quizAnswer?.quizId === quiz.id ? identity.quizAnswer.choice : null;
  }

  /**
   * 参加者の接続へ、その人に合わせたイベントを送る。接続ごとに作るので、他の人のものは混ざらない。
   * 同じ人の古い接続は置き換え時に閉じるので、同じ人へ二重には届かない。
   */
  private sendToParticipants(eventFor: (identity: ParticipantIdentity) => ParticipantEvent): void {
    for (const ws of this.ctx.getWebSockets("participant")) {
      const identity = socketIdentityOf(ws);
      if (identity?.role !== "participant") continue;
      try {
        ws.send(JSON.stringify(eventFor(identity)));
      } catch (error) {
        console.warn("参加者への送信に失敗しました", error);
      }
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
    this.notifyParticipantCount();
  }

  /**
   * つながっている参加者の接続の数。閉じ始めた接続 (置き換えで閉じた古い接続、いま閉じた接続) は一覧に残りうるので、開いているものだけ数える。
   * メモリの数え上げは休止で消えるので使わず、Runtime が復元する一覧から毎回数える。
   */
  private participantCount(): number {
    return this.ctx.getWebSockets("participant").filter((ws) => ws.readyState === WebSocket.OPEN)
      .length;
  }

  /** 数が変わったときだけ、ホストへ知らせる。 */
  private notifyParticipantCount(): void {
    const count = this.participantCount();
    if (count === this.lastNotifiedParticipantCount) return;
    this.lastNotifiedParticipantCount = count;
    this.broadcast({ type: "participants", count });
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

type ParticipantIdentity = Extract<SocketIdentity, { role: "participant" }>;

const quizOpenEvent = (
  quiz: OpenQuiz,
  now: number,
  answered: QuizChoice | null,
): ParticipantEvent => ({
  type: "quiz-open",
  quizId: quiz.id,
  remainingMs: remainingMs(quiz, now),
  durationMs: quiz.closesAt - quiz.openedAt,
  choiceCount: quiz.choiceCount,
  answered,
});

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
