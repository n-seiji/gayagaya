import {
  COMMENT_POST_INTERVAL_MS,
  DEFAULT_DIRECTION,
  DEFAULT_FLOW_SPEED,
  REACTION_POST_INTERVAL_MS,
  SNAPSHOT_COMMENT_LIMIT,
  isDirection,
  isFlowSpeed,
  isSuperchatAmount,
  type Comment,
  type CreateCommentInput,
  type Direction,
  type FlowSpeed,
  type ReactionCounts,
  type ServerEvent,
  type SuperchatAmount,
  type User,
} from "@nico-dou/shared";
import { DurableObject } from "cloudflare:workers";
import type { AuthUser } from "./session";

type UserRow = Readonly<{
  id: string;
  email: string;
  name: string;
  superchat_total: number;
}>;

type CommentJoinRow = Readonly<{
  id: string;
  body: string;
  direction: string;
  superchat_amount: number | null;
  flow_speed: string;
  seq: number;
  created_at: number;
  user_id: string;
  user_name: string;
  user_email: string;
}>;

/** `postComment` の結果。間隔制限のときだけ `ok: false`。 */
export type PostCommentResult =
  | Readonly<{ ok: true; comment: Comment; superchatTotal: number; duplicate: boolean }>
  | Readonly<{ ok: false; reason: "rate_limited" }>;

/** `postReactions` の結果。間隔制限のときだけ `ok: false`。 */
export type PostReactionsResult =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; reason: "rate_limited" }>;

const COMMENT_JOIN_COLUMNS =
  "c.id, c.body, c.direction, c.superchat_amount, c.flow_speed, c.seq, c.created_at, " +
  "u.id AS user_id, u.name AS user_name, u.email AS user_email";

const FROM_COMMENTS_JOIN = "FROM comments c JOIN users u ON u.id = c.user_id";

const rowToUser = (row: UserRow): User => ({
  id: row.id,
  email: row.email,
  name: row.name,
  superchatTotal: row.superchat_total,
});

const toSuperchatAmount = (value: number | null): SuperchatAmount | null =>
  value !== null && isSuperchatAmount(value) ? value : null;

const toFlowSpeed = (value: string): FlowSpeed => (isFlowSpeed(value) ? value : DEFAULT_FLOW_SPEED);

const rowToComment = (row: CommentJoinRow): Comment => ({
  id: row.id,
  body: row.body,
  direction: (isDirection(row.direction) ? row.direction : DEFAULT_DIRECTION) satisfies Direction,
  superchatAmount: toSuperchatAmount(row.superchat_amount),
  flowSpeed: toFlowSpeed(row.flow_speed),
  seq: row.seq,
  createdAt: row.created_at,
  user: { id: row.user_id, name: row.user_name, email: row.user_email },
});

/** 単一インスタンス (`main`) で全状態を保持する Durable Object。 */
export class Room extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => this.migrate());
  }

  /** `PRAGMA user_version` は DO の SQLite storage では使えないため、
   *  `_sql_schema_migrations` テーブルでバージョンを管理する。 */
  private migrate(): void {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS _sql_schema_migrations (
        id INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);
    const currentVersion = this.ctx.storage.sql
      .exec<{ version: number }>(
        "SELECT COALESCE(MAX(id), 0) as version FROM _sql_schema_migrations",
      )
      .one().version;

    // 各バージョンの DDL は transactionSync 内で実行し、途中失敗時は全体をロールバックする。
    if (currentVersion < 1) {
      this.ctx.storage.transactionSync(() => {
        this.ctx.storage.sql.exec(`
          CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL,
            name TEXT NOT NULL,
            superchat_total INTEGER NOT NULL,
            created_at INTEGER NOT NULL
          )
        `);
        this.ctx.storage.sql.exec(`
          CREATE TABLE IF NOT EXISTS comments (
            id TEXT PRIMARY KEY,
            client_id TEXT NOT NULL UNIQUE,
            user_id TEXT NOT NULL,
            body TEXT NOT NULL,
            direction TEXT NOT NULL,
            superchat_amount INTEGER,
            seq INTEGER NOT NULL,
            created_at INTEGER NOT NULL
          )
        `);
        this.ctx.storage.sql.exec(`
          CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
          )
        `);
        this.ctx.storage.sql.exec("INSERT INTO _sql_schema_migrations (id) VALUES (1)");
      });
    }

    // 速度は投稿時に決まる。既存の行は normal として扱う。
    if (currentVersion < 2) {
      this.ctx.storage.transactionSync(() => {
        this.ctx.storage.sql.exec(
          "ALTER TABLE comments ADD COLUMN flow_speed TEXT NOT NULL DEFAULT 'normal'",
        );
        this.ctx.storage.sql.exec("INSERT INTO _sql_schema_migrations (id) VALUES (2)");
      });
    }
  }

  /** ユーザーを upsert する (初回は合計金額 0)。ログイン時と投稿時で共通に使う。 */
  async upsertUser(user: AuthUser): Promise<User> {
    return this.ctx.storage.transactionSync(() => {
      this.upsertUserLocked(user, Date.now());
      const row = this.findUserRowLocked(user.sub);
      // upsert 直後なので必ず行がある。
      return row
        ? rowToUser(row)
        : { id: user.sub, email: user.email, name: user.name, superchatTotal: 0 };
    });
  }

  /** `/api/me` 用。行が無ければセッションの内容から組み立てる (書き込みはしない)。 */
  async getUser(user: AuthUser): Promise<User> {
    const row = this.findUserRowLocked(user.sub);
    return row
      ? rowToUser(row)
      : { id: user.sub, email: user.email, name: user.name, superchatTotal: 0 };
  }

  /**
   * コメントを保存する。`client_id` が既存なら保存済みを返し、二重投稿も配信もしない。
   * 同じユーザーの投稿間隔が短すぎれば `rate_limited` を返す。
   */
  async postComment(user: AuthUser, input: CreateCommentInput): Promise<PostCommentResult> {
    const now = Date.now();
    const id = crypto.randomUUID();

    const result = this.ctx.storage.transactionSync((): PostCommentResult => {
      const existing = this.findCommentByClientIdLocked(input.clientId);
      if (existing) {
        return {
          ok: true,
          comment: existing,
          superchatTotal: this.userTotalLocked(user.sub),
          duplicate: true,
        };
      }

      const last = this.ctx.storage.sql
        .exec<{ last_at: number | null }>(
          "SELECT MAX(created_at) AS last_at FROM comments WHERE user_id = ?",
          user.sub,
        )
        .one();
      if (last.last_at !== null && now - last.last_at < COMMENT_POST_INTERVAL_MS) {
        return { ok: false, reason: "rate_limited" };
      }

      this.upsertUserLocked(user, now);
      const seq = this.nextSeqLocked();
      const superchatAmount = input.superchatAmount ?? null;
      this.ctx.storage.sql.exec(
        "INSERT INTO comments (id, client_id, user_id, body, direction, superchat_amount, flow_speed, seq, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        id,
        input.clientId,
        user.sub,
        input.body,
        input.direction,
        superchatAmount,
        input.flowSpeed,
        seq,
        now,
      );
      // コメントの INSERT と合計の加算を同じ transactionSync で行う (合計は集計し直さない)。
      if (superchatAmount !== null) {
        this.ctx.storage.sql.exec(
          "UPDATE users SET superchat_total = superchat_total + ? WHERE id = ?",
          superchatAmount,
          user.sub,
        );
      }
      const comment: Comment = {
        id,
        body: input.body,
        direction: input.direction,
        superchatAmount,
        flowSpeed: input.flowSpeed,
        seq,
        createdAt: now,
        user: { id: user.sub, name: user.name, email: user.email },
      };
      return {
        ok: true,
        comment,
        superchatTotal: this.userTotalLocked(user.sub),
        duplicate: false,
      };
    });

    if (result.ok && !result.duplicate) {
      this.broadcast({ type: "comment", comment: result.comment });
      // 合計金額が変わったときだけ user も配信する (金額無しの新規投稿では配信しない)。
      if (result.comment.superchatAmount !== null) {
        this.broadcast({
          type: "user",
          user: { ...result.comment.user, superchatTotal: result.superchatTotal },
        });
      }
    }
    return result;
  }

  /**
   * リアクションを配信するだけ。テーブルには保存せず、ユーザーの行も作らない (設計書 4.5)。
   * 間隔制限の最終送信時刻だけ meta テーブルに持つ (コメントの最終時刻は comments から読むのと同じく、
   * ハイバネーションをまたいでも効くように永続化する)。
   */
  async postReactions(user: AuthUser, counts: ReactionCounts): Promise<PostReactionsResult> {
    const now = Date.now();
    const result = this.ctx.storage.transactionSync((): PostReactionsResult => {
      const key = `reaction_last_at:${user.sub}`;
      const last = this.readMeta(key);
      if (last !== null && now - Number(last) < REACTION_POST_INTERVAL_MS) {
        return { ok: false, reason: "rate_limited" };
      }
      this.writeMeta(key, String(now));
      return { ok: true };
    });

    if (result.ok) {
      this.broadcast({ type: "reaction", counts });
    }
    return result;
  }

  /** コメントを消し、存在すれば `delete` を配信する。存在しなければ false。 */
  async deleteComment(id: string): Promise<boolean> {
    const existing = this.ctx.storage.sql
      .exec<{ id: string }>("SELECT id FROM comments WHERE id = ?", id)
      .toArray()[0];
    if (!existing) return false;
    this.ctx.storage.sql.exec("DELETE FROM comments WHERE id = ?", id);
    this.broadcast({ type: "delete", id });
    return true;
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/api/host/ws") {
      return new Response(JSON.stringify({ error: "Not Found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }
    if ((request.headers.get("Upgrade") ?? "").toLowerCase() !== "websocket") {
      return new Response(JSON.stringify({ error: "Expected WebSocket upgrade" }), {
        status: 426,
        headers: { "Content-Type": "application/json" },
      });
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);

    const event: ServerEvent = {
      type: "snapshot",
      comments: this.listSnapshotCommentsLocked(),
      users: this.listUsersLocked(),
    };
    server.send(JSON.stringify(event));

    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(): Promise<void> {
    // クライアントからのメッセージは扱わない (受信専用チャンネル)
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // already closed
    }
  }

  /** `getWebSockets()` はハイバネート復帰後も Runtime が復元する一覧なので、
   *  メモリ上のキャッシュを持たずに毎回これを走査する。 */
  private broadcast(event: ServerEvent): void {
    const payload = JSON.stringify(event);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(payload);
      } catch {
        // 送信失敗は無視 (次回 snapshot で復元される)
      }
    }
  }

  private findUserRowLocked(userId: string): UserRow | null {
    const row = this.ctx.storage.sql
      .exec<UserRow>("SELECT id, email, name, superchat_total FROM users WHERE id = ?", userId)
      .toArray()[0];
    return row ?? null;
  }

  private userTotalLocked(userId: string): number {
    return this.findUserRowLocked(userId)?.superchat_total ?? 0;
  }

  private upsertUserLocked(user: AuthUser, now: number): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO users (id, email, name, superchat_total, created_at) VALUES (?, ?, ?, 0, ?) " +
        "ON CONFLICT(id) DO UPDATE SET email = excluded.email, name = excluded.name",
      user.sub,
      user.email,
      user.name,
      now,
    );
  }

  private findCommentByClientIdLocked(clientId: string): Comment | null {
    const row = this.ctx.storage.sql
      .exec<CommentJoinRow>(
        `SELECT ${COMMENT_JOIN_COLUMNS} ${FROM_COMMENTS_JOIN} WHERE c.client_id = ?`,
        clientId,
      )
      .toArray()[0];
    return row ? rowToComment(row) : null;
  }

  private listSnapshotCommentsLocked(): Comment[] {
    const rows = this.ctx.storage.sql
      .exec<CommentJoinRow>(
        `SELECT ${COMMENT_JOIN_COLUMNS} ${FROM_COMMENTS_JOIN} ORDER BY c.seq DESC LIMIT ?`,
        SNAPSHOT_COMMENT_LIMIT,
      )
      .toArray();
    return rows.map(rowToComment);
  }

  private listUsersLocked(): User[] {
    const rows = this.ctx.storage.sql
      .exec<UserRow>(
        "SELECT id, email, name, superchat_total FROM users ORDER BY superchat_total DESC, id ASC",
      )
      .toArray();
    return rows.map(rowToUser);
  }

  private readMeta(key: string): string | null {
    const row = this.ctx.storage.sql
      .exec<{ value: string | null }>("SELECT value FROM meta WHERE key = ?", key)
      .toArray()[0];
    return row?.value ?? null;
  }

  private writeMeta(key: string, value: string): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      key,
      value,
    );
  }

  /** `transactionSync()` の中でのみ呼ぶ (seq 採番と INSERT を同一トランザクションで確定させる)。 */
  private nextSeqLocked(): number {
    const current = Number(this.readMeta("seq") ?? "0");
    const next = current + 1;
    this.writeMeta("seq", String(next));
    return next;
  }
}
