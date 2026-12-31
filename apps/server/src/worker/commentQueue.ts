import {
  DEFAULT_DIRECTION,
  DEFAULT_FLOW_SPEED,
  DEFAULT_TEXT_SIZE,
  isDirection,
  isFlowSpeed,
  isSuperchatAmount,
  isTextSize,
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
  text_size: string;
  created_at: number;
  user_id: string;
  user_name: string;
}>;

const COLUMNS =
  "seq, id, body, direction, superchat_amount, flow_speed, text_size, created_at, user_id, user_name";

/** 大きさの列の定義。テーブルを作るときと、列を足す前に作ったテーブルに足すときで同じものを使う。 */
const TEXT_SIZE_COLUMN = `text_size TEXT NOT NULL DEFAULT '${DEFAULT_TEXT_SIZE}'`;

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
  textSize: isTextSize(row.text_size) ? row.text_size : DEFAULT_TEXT_SIZE,
  seq: row.seq,
  createdAt: row.created_at,
  user: { id: row.user_id, name: row.user_name },
});

/**
 * ホストアプリがまだ受け取り確認 (ack) していないコメントの待ち行列。
 * seq は ack や上限で消えた番号を再利用しない (アプリが「seq N まで受け取った」と言えば、それより後は必ず新しいコメントだと言えるようにする)。
 * AUTOINCREMENT にすると 1 件ごとに sqlite_sequence も書き換わって書き込みが 1 行増えるので、
 * 採番はここで行う: 時刻 (ミリ秒) と「直前の seq + 1」の大きい方。
 * 休止から戻っても、時刻は休止の前に付けた seq より大きい (休止には数秒の無通信が要る)。
 */
export class CommentQueue {
  // 列を足す前のテーブルかどうかを、このインスタンスで確かめたか。休止から戻るたびに 1 度だけ見る。
  private columnsChecked = false;
  // 預かり中の clientId -> seq。seq の小さい順。重複と上限の判定のたびに表を読まないよう、最初に使うとき 1 度だけ読み込む。
  private index: Map<string, number> | null = null;
  // 最後に採った seq。全部 ack して索引が空になっても、次の採番がこれを下回らないようにする。
  private lastSeq = 0;

  constructor(
    private readonly sql: SqlStorage,
    private readonly maxQueued: number,
  ) {}

  /** ルームを作った時にだけ呼ぶ。存在しないルームへの問い合わせでテーブルを作らないため、構築時には作らない。 */
  init(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS comments (
        seq INTEGER PRIMARY KEY,
        id TEXT NOT NULL,
        client_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        body TEXT NOT NULL,
        direction TEXT NOT NULL,
        superchat_amount INTEGER,
        flow_speed TEXT NOT NULL,
        ${TEXT_SIZE_COLUMN},
        created_at INTEGER NOT NULL
      )
    `);
    this.columnsChecked = true;
  }

  /**
   * 大きさの列を足す前に作ったテーブル (配備の時点で開いていたルーム) に、列を足す。ルームは 24 時間で消えるので、
   * 移行の仕組みは持たず、ここだけで足りる。テーブルの無い (存在しない) ルームでは何も作らない。
   * 古いテーブルは AUTOINCREMENT と UNIQUE のままだが、seq を明示して入れるので、そのまま使える。
   */
  private ensureColumns(): void {
    if (this.columnsChecked) return;
    const hasTable =
      this.sql
        .exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'comments'")
        .toArray().length > 0;
    if (
      hasTable &&
      !this.sql.exec("SELECT * FROM comments LIMIT 0").columnNames.includes("text_size")
    ) {
      this.sql.exec(`ALTER TABLE comments ADD COLUMN ${TEXT_SIZE_COLUMN}`);
    }
    this.columnsChecked = true;
  }

  /** 索引を返す。最初の 1 度だけテーブルから読む。 */
  private loadIndex(): Map<string, number> {
    this.ensureColumns();
    if (this.index) return this.index;
    const rows = this.sql
      .exec<{ seq: number; client_id: string }>("SELECT seq, client_id FROM comments ORDER BY seq")
      .toArray();
    this.index = new Map(rows.map((row) => [row.client_id, row.seq]));
    this.lastSeq = rows.at(-1)?.seq ?? 0;
    return this.index;
  }

  /** 追加して返す。上限を超えたぶんは古いものから捨てる。 */
  enqueue(user: SessionUser, input: CreateCommentInput, now: number): SealedComment {
    const index = this.loadIndex();
    const id = crypto.randomUUID();
    const seq = Math.max(now, this.lastSeq + 1);
    this.sql.exec(
      "INSERT INTO comments (seq, id, client_id, user_id, user_name, body, direction, superchat_amount, flow_speed, text_size, created_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      seq,
      id,
      input.clientId,
      user.id,
      user.name,
      input.body,
      input.direction,
      input.superchatAmount ?? null,
      input.flowSpeed,
      input.textSize,
      now,
    );
    index.set(input.clientId, seq);
    this.lastSeq = seq;

    // 古い方から、上限を超えたぶんだけ捨てる。
    let excess = index.size - this.maxQueued;
    for (const queued of index.values()) {
      if (excess <= 0) break;
      excess -= 1;
      if (excess === 0) this.ack(queued);
    }
    return {
      id,
      body: input.body,
      direction: input.direction,
      superchatAmount: input.superchatAmount ?? null,
      flowSpeed: input.flowSpeed,
      textSize: input.textSize,
      seq,
      createdAt: now,
      user,
    };
  }

  /** 預かり中のコメントを clientId で探す。ack 済みで消えたものは見つからない。 */
  findByClientId(clientId: string): SealedComment | null {
    const seq = this.loadIndex().get(clientId);
    if (seq === undefined) return null;
    const row = this.sql
      .exec<CommentRow>(`SELECT ${COLUMNS} FROM comments WHERE seq = ?`, seq)
      .toArray()[0];
    return row ? rowToComment(row) : null;
  }

  /** 預かり中のコメントを古い順に返す。 */
  list(): SealedComment[] {
    this.ensureColumns();
    return this.sql
      .exec<CommentRow>(`SELECT ${COLUMNS} FROM comments ORDER BY seq ASC`)
      .toArray()
      .map(rowToComment);
  }

  /** seq 以下をすべて消す。 */
  ack(seq: number): void {
    this.sql.exec("DELETE FROM comments WHERE seq <= ?", seq);
    // 索引をまだ読んでいなければ、読むときにテーブルから作るので合わせる必要は無い。
    if (!this.index) return;
    for (const [clientId, queued] of this.index) {
      if (queued > seq) break;
      this.index.delete(clientId);
    }
  }
}
