import {
  DEFAULT_DIRECTION,
  DEFAULT_FLOW_SPEED,
  isDirection,
  isFlowSpeed,
  isSuperchatAmount,
  type CreateCommentInput,
  type SealedBody,
  type SealedComment,
  type SessionUser,
} from "@gayagaya/shared";

type CommentRow = Readonly<{
  seq: number;
  id: string;
  body: string;
  direction: string;
  superchat_amount: number | null;
  flow_speed: string;
  created_at: number;
  user_id: string;
  user_name: string;
}>;

const COLUMNS =
  "seq, id, body, direction, superchat_amount, flow_speed, created_at, user_id, user_name";

const rowToComment = (row: CommentRow): SealedComment => ({
  id: row.id,
  // 保存するのは検証済みの封だけなので、読み戻すときに検証し直さない。
  body: row.body as SealedBody,
  direction: isDirection(row.direction) ? row.direction : DEFAULT_DIRECTION,
  superchatAmount:
    row.superchat_amount !== null && isSuperchatAmount(row.superchat_amount)
      ? row.superchat_amount
      : null,
  flowSpeed: isFlowSpeed(row.flow_speed) ? row.flow_speed : DEFAULT_FLOW_SPEED,
  seq: row.seq,
  createdAt: row.created_at,
  user: { id: row.user_id, name: row.user_name },
});

/**
 * ホストアプリがまだ受け取り確認 (ack) していないコメントの待ち行列。
 * seq は AUTOINCREMENT にして、ack や上限で消えた番号を再利用しない
 * (アプリが「seq N まで受け取った」と言えば、それより後は必ず新しいコメントだと言えるようにする)。
 */
export class CommentQueue {
  constructor(
    private readonly sql: SqlStorage,
    private readonly maxQueued: number,
  ) {}

  /** ルームを作った時にだけ呼ぶ。存在しないルームへの問い合わせでテーブルを作らないため、構築時には作らない。 */
  init(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS comments (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL,
        client_id TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        body TEXT NOT NULL,
        direction TEXT NOT NULL,
        superchat_amount INTEGER,
        flow_speed TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )
    `);
  }

  /** 追加して返す。上限を超えたぶんは古いものから捨てる。 */
  enqueue(user: SessionUser, input: CreateCommentInput, now: number): SealedComment {
    const id = crypto.randomUUID();
    const row = this.sql
      .exec<{ seq: number }>(
        "INSERT INTO comments (id, client_id, user_id, user_name, body, direction, superchat_amount, flow_speed, created_at) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq",
        id,
        input.clientId,
        user.id,
        user.name,
        input.body,
        input.direction,
        input.superchatAmount ?? null,
        input.flowSpeed,
        now,
      )
      .one();
    this.sql.exec(
      "DELETE FROM comments WHERE seq IN (SELECT seq FROM comments ORDER BY seq DESC LIMIT -1 OFFSET ?)",
      this.maxQueued,
    );
    return {
      id,
      body: input.body,
      direction: input.direction,
      superchatAmount: input.superchatAmount ?? null,
      flowSpeed: input.flowSpeed,
      seq: row.seq,
      createdAt: now,
      user,
    };
  }

  /** 預かり中のコメントを clientId で探す。ack 済みで消えたものは見つからない。 */
  findByClientId(clientId: string): SealedComment | null {
    const row = this.sql
      .exec<CommentRow>(`SELECT ${COLUMNS} FROM comments WHERE client_id = ?`, clientId)
      .toArray()[0];
    return row ? rowToComment(row) : null;
  }

  /** 預かり中のコメントを古い順に返す。 */
  list(): SealedComment[] {
    return this.sql
      .exec<CommentRow>(`SELECT ${COLUMNS} FROM comments ORDER BY seq ASC`)
      .toArray()
      .map(rowToComment);
  }

  /** seq 以下をすべて消す。 */
  ack(seq: number): void {
    this.sql.exec("DELETE FROM comments WHERE seq <= ?", seq);
  }
}
