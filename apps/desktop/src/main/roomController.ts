import path from "node:path";
import type { Comment, SealedComment, ServerConfig, ServerEvent } from "@gayagaya/shared";
import type {
  ControlEvent,
  OverlayEvent,
  QuizOpenResult,
  QuizStartResult,
  RoomSession,
  RoomState,
} from "../shared/types";
import { ackSeq, openCommentLog, type CommentLog } from "./commentLog";
import { HostConnection } from "./connection";
import { createRoomOnServer, fetchServerConfig, parseCreateRoomOptions } from "./roomApi";
import { PreparedQuizzes } from "./preparedQuizzes";
import { QuizController } from "./quizController";
import type { QuizListStore } from "./quizListStore";
import { createRoomKeys, restoreRoomKeys, type RoomKeys } from "./roomKeys";
import { initialRoomState, reduceRoom, roomOf, type RoomEvent } from "./roomState";
import type { RoomStore, StoredRoom } from "./roomStore";
import { openComment } from "./sealedComments";
import { joinUrlFor, type ServerUrlResolution } from "./serverUrl";
import type { MainTexts } from "./texts";
import { UserFacingError } from "./userFacingError";

const SOCKET_EVENT = {
  connecting: "socket-connecting",
  connected: "socket-open",
  disconnected: "socket-closed",
} as const;
/** setTimeout が受け付ける最大の待ち時間。ルームの寿命 (24 時間) よりずっと長い。 */
const MAX_TIMER_MS = 2 ** 31 - 1;

export type RoomControllerDeps = Readonly<{
  server: ServerUrlResolution;
  roomsDir: string;
  store: RoomStore;
  quizStore: QuizListStore;
  texts: MainTexts;
  emitControl: (event: ControlEvent) => void;
  emitOverlay: (event: OverlayEvent) => void;
}>;

/**
 * ルーム 1 つぶんの持ち物。コメントの処理は、受け取った時点のものを掴んで最後まで使う。
 * ルームが切り替わったあとも、処理中のコメントは元の記録へ書き終えるが、表示・ack・状態の変更は `current` のあいだだけ。
 */
type HeldRoom = {
  readonly roomId: string;
  readonly hostKey: string;
  readonly keys: RoomKeys;
  log: CommentLog | undefined;
  lastAcked: number;
  /** ルームごとに分ける (旧ルームの遅い追記で、新しいルームの処理を待たせない)。 */
  queue: Promise<void>;
  current: boolean;
};

/**
 * ルームの状態・コメントの記録・サーバーとの接続をひとまとめに持つ、main プロセスの唯一の持ち主。
 * renderer は表示するだけで、鍵にも通信にも触れない。
 */
export class RoomController {
  private state: RoomState = initialRoomState;
  private held: HeldRoom | undefined;
  /** 出題を送って、サーバーの受理を待っている問題の ID。 */
  private startingQuizId: string | undefined;
  private expiryTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly connection: HostConnection;
  private readonly quiz: QuizController;
  private readonly quizzes: PreparedQuizzes;

  constructor(private readonly deps: RoomControllerDeps) {
    this.quizzes = new PreparedQuizzes({
      store: deps.quizStore,
      texts: deps.texts,
      emitControl: deps.emitControl,
      newId: () => crypto.randomUUID(),
    });
    this.quiz = new QuizController({
      texts: deps.texts,
      isConnected: () => this.state.kind === "connected",
      send: (message) => this.connection.send(message),
      emitControl: deps.emitControl,
      emitOverlay: deps.emitOverlay,
      now: () => Date.now(),
      newId: () => crypto.randomUUID(),
    });
    this.connection = new HostConnection({
      onEvent: (event) => this.handleServerEvent(event),
      onStatus: (status) => {
        if (status === "connecting" && this.held) this.held.lastAcked = 0;
        // 返事を待っている出題は、つながっていないあいだは返事を受け取れない。
        if (status !== "connected") this.quiz.connectionLost();
        this.dispatch({ type: SOCKET_EVENT[status] });
      },
      onUnauthorized: () =>
        this.dispatch({ type: "unauthorized", message: deps.texts.unauthorized }),
      onGone: () => this.dispatch({ type: "gone" }),
    });
  }

  /** 窓が読み込み終わったときに、今の状態を送り直すためのイベント。 */
  initialControlEvents(): readonly ControlEvent[] {
    return [
      { type: "state", state: this.state },
      this.historyEvent(),
      ...this.quiz.controlEvents(),
      this.quizzes.controlEvent(),
      // 壊れた一覧を読めなかった理由は、窓が読み込み直しても見えるように、ここで毎回出す。
      ...quizListFailure(this.quizzes.loadFailure()),
    ];
  }

  initialOverlayEvents(): readonly OverlayEvent[] {
    const quiz = this.quiz.overlayEvent();
    return [
      { type: "history", comments: this.held?.log?.comments() ?? [] },
      ...(quiz ? [quiz] : []),
    ];
  }

  /** 起動時に 1 回。保存されたルームがあれば、期限内なら再接続する。 */
  async start(): Promise<void> {
    await this.quizzes.load();
    if (!this.deps.server.ok) {
      this.dispatch({ type: "config-invalid", message: this.deps.server.message });
      return;
    }
    let stored;
    try {
      stored = await this.deps.store.load();
    } catch (error) {
      console.error(error);
      this.dispatch({
        type: "storage-failed",
        message: userMessage(error, this.deps.texts.loadFailed),
      });
      return;
    }
    if (!stored) {
      this.dispatch({ type: "no-saved-room" });
      return;
    }
    let keys: RoomKeys;
    try {
      keys = await restoreRoomKeys(stored.keys);
    } catch (error) {
      console.error(error);
      this.dispatch({ type: "storage-failed", message: this.deps.texts.loadFailed });
      return;
    }
    const room = this.sessionOf(stored.room);
    this.dispatch({ type: "restore", room, now: Date.now() });
    const held = heldRoom(room, stored.hostKey, keys);
    if ((await this.attachRoom(held, room)) && this.isConnecting()) this.connect(room);
  }

  /** 操作窓が、Google ログインの選択肢を出すか決めるために聞く。分からなければ null (操作窓は出さず、あとで聞き直す)。 */
  async serverConfig(): Promise<ServerConfig | null> {
    if (!this.deps.server.ok) return null;
    try {
      return await fetchServerConfig(this.deps.server.origin);
    } catch (error) {
      console.error(error);
      return null;
    }
  }

  /** `rawOptions` は操作窓から来た値なので、使う前にここで検証する。 */
  async createRoom(rawOptions?: unknown): Promise<void> {
    if (!this.deps.server.ok || this.isCreating()) return;
    this.dispatch({ type: "create-requested" });
    if (!this.isCreating()) return;
    // 以後、旧ルームの記録の読み込みや追記の結果では、作成中の状態を変えない (変えてよいのは、この作成の結果だけ)。
    // 旧ルームの一覧と記録は、作成に失敗したときのために、新しい記録に付け替えるまで残す。
    if (this.held) this.held.current = false;
    try {
      const options = parseCreateRoomOptions(rawOptions, this.deps.texts);
      if (!(await this.deps.store.canPersist())) {
        throw new UserFacingError(this.deps.texts.encryptionUnavailable);
      }
      const { keys, stored: storedKeys } = await createRoomKeys();
      const created = await createRoomOnServer(
        this.deps.server.origin,
        options,
        storedKeys.publicKey,
        this.deps.texts,
      );
      const stored: StoredRoom = {
        room: { roomId: created.roomId, expiresAt: created.expiresAt, access: options.access },
        hostKey: created.hostKey,
        keys: storedKeys,
      };
      const room = this.sessionOf(stored.room);
      await this.deps.store.save(stored);
      this.resetQuiz();
      await this.attachRoom(heldRoom(room, created.hostKey, keys), room);
      this.dispatch({ type: "created", room });
      if (this.isConnecting()) this.connect(room);
    } catch (error) {
      console.error(error);
      this.dispatch({
        type: "create-failed",
        message: userMessage(error, this.deps.texts.createFailed),
      });
    }
  }

  /** 今のルームを手元から外す。サーバーのコピーは期限で消える。コメントの記録は残す。 */
  async endRoom(): Promise<void> {
    const before = this.state;
    this.dispatch({ type: "end-requested" });
    if (this.state === before) return;
    try {
      await this.deps.store.clear();
    } catch (error) {
      // ルームを持ったまま残すので、鍵はまだ手元にある。保存エラーから、終了をやり直せる。
      console.error(error);
      this.dispatch({ type: "storage-failed", message: this.deps.texts.endFailed });
      throw error;
    }
    this.detachRoom();
    this.dispatch({ type: "end" });
    this.deps.emitOverlay({ type: "room-left" });
    this.broadcastHistory();
  }

  /** `rawInput` は操作窓から来た値なので、使う前に検証する。 */
  saveQuiz(rawInput: unknown): Promise<QuizStartResult> {
    // 操作窓の表示が届く前の操作に備える。出題を送っている問題の書き換えは断る (ほかの問題は変えられる)。
    if (
      this.startingQuizId !== undefined &&
      (rawInput as { id?: unknown } | null)?.id === this.startingQuizId
    ) {
      return Promise.resolve({ ok: false, message: this.deps.texts.quizEditWhileOpening });
    }
    return this.quizzes.save(rawInput);
  }

  /** `rawText` は操作窓から貼られた文字列なので、使う前に検証する。 */
  importQuizzes(rawText: unknown): Promise<QuizStartResult> {
    return this.quizzes.importQuizzes(rawText);
  }

  setAllQuizSeconds(rawSeconds: unknown): Promise<QuizStartResult> {
    return this.quizzes.setAllSeconds(rawSeconds);
  }

  deleteQuiz(id: string): Promise<void> {
    if (id === this.startingQuizId) {
      return Promise.reject(new UserFacingError(this.deps.texts.quizEditWhileOpening));
    }
    return this.quizzes.remove(id);
  }

  moveQuiz(id: string, toIndex: unknown): Promise<void> {
    return this.quizzes.move(id, toIndex);
  }

  /**
   * 用意した問題を出す。サーバーが受理するまで待ち、出題が開いたときだけ「出した」に入れる。
   * 待つあいだに問題が一覧から消えていたら、出題は開くが、「出した」には入れない (一覧に無い ID を覚えない)。
   */
  async startPreparedQuiz(id: string): Promise<QuizOpenResult> {
    const prepared = this.quizzes.find(id);
    if (!prepared) return { ok: false, message: this.deps.texts.quizGone };
    // 待ちに入ったときだけ、この問題を「出題を始めているところ」にする (断られた出題が、別の出題の待ちを塞がない)。
    const owner = this.startingQuizId === undefined;
    if (owner) this.startingQuizId = id;
    try {
      const result = await this.quiz.start(prepared);
      if (result.ok && this.quizzes.find(id)) this.quizzes.markAsked(id);
      return result;
    } finally {
      if (owner) this.startingQuizId = undefined;
    }
  }

  /** 操作窓のボタンを通らない出題 (ショートカット・メニューバー) が失敗した理由を出す。次の出題かルームを離れるまで残る。 */
  notifyQuiz(message: string): void {
    this.quiz.notify(message);
  }

  closeQuizNow(): void {
    this.quiz.closeNow();
  }

  showFinalResults(): void {
    this.quiz.showFinalResults();
  }

  showSuperchatRanking(): void {
    this.quiz.showSuperchatRanking(this.held?.log?.comments() ?? []);
  }

  hideQuiz(): void {
    this.quiz.hide();
  }

  async deleteComment(id: string): Promise<void> {
    const log = this.held?.log;
    // ルームを切り替える直前に押された削除は、切り替わったあとに届くことがある。消していないのに成功にしない。
    if (!log?.comments().some((comment) => comment.id === id)) {
      throw new UserFacingError(this.deps.texts.commentGone);
    }
    await log.remove(id);
    this.broadcastHistory();
  }

  joinUrl(): string | null {
    return roomOf(this.state)?.joinUrl ?? null;
  }

  /** 書き出す内容の元。ルームが無ければ null。 */
  exportSource(): Readonly<{ room: RoomSession; comments: readonly Comment[] }> | null {
    const room = roomOf(this.state);
    return room && this.held?.log ? { room, comments: this.held.log.comments() } : null;
  }

  stop(): void {
    this.connection.stop();
    this.resetQuiz();
    clearTimeout(this.expiryTimer);
  }

  private resetQuiz(): void {
    this.quiz.reset();
    this.quizzes.clearAsked();
  }

  private sessionOf(room: StoredRoom["room"]): RoomSession {
    const origin = this.deps.server.ok ? this.deps.server.origin : "";
    return { ...room, joinUrl: joinUrlFor(origin, room.roomId) };
  }

  private isCreating(): boolean {
    return this.state.kind === "creating";
  }

  /** dispatch のあとに状態を見直すための入口 (型の絞り込みが古いまま残らないようにする)。 */
  private isConnecting(): boolean {
    return this.state.kind === "connecting";
  }

  private connect(room: RoomSession): void {
    if (!this.deps.server.ok || this.held === undefined) return;
    this.connection.start({
      serverUrl: this.deps.server.origin,
      roomId: room.roomId,
      hostKey: this.held.hostKey,
    });
  }

  private dispatch(event: RoomEvent): void {
    const next = reduceRoom(this.state, event);
    if (next === this.state) return;
    this.state = next;
    // つなぎ直す見込みのない状態では、接続も期限の見張りも止める。
    if (next.kind !== "connecting" && next.kind !== "connected" && next.kind !== "disconnected") {
      this.connection.stop();
      clearTimeout(this.expiryTimer);
      this.resetQuiz();
    }
    this.deps.emitControl({ type: "state", state: next });
  }

  /**
   * 記録を開いて、このルームを今のものにする。開いている間に別のルームへ切り替わった・手放した場合は、何もせず false。
   * 手放している最中 (`ending`) に読み終えた記録は取り込む (鍵を消せなかったときに、履歴と書き出しを使えるように)。
   */
  private async attachRoom(held: HeldRoom, room: RoomSession): Promise<boolean> {
    if (this.held) this.held.current = false;
    // 旧ルームの処理が `room-left` のあとに結果を流さないよう、通知の前に旧ログを外す。新しい記録を開けなくても旧ルームの行が残らないよう、空の履歴も送る。
    this.held = held;
    this.deps.emitOverlay({ type: "room-left" });
    this.broadcastHistory();
    let log: CommentLog;
    try {
      log = await openCommentLog(path.join(this.deps.roomsDir, `${room.roomId}.ndjson`));
    } catch (error) {
      console.error(error);
      // 手放している最中に保存エラーへ移すと、終了をもう一度始められてしまう。
      // 作成中はまだ状態がルームを持たないので、ここで渡す (鍵は保存済み。作り直しで上書きさせない)。
      if (held.current && this.state.kind !== "ending") {
        this.dispatch({ type: "storage-failed", message: this.deps.texts.writeFailed, room });
      }
      return false;
    }
    if (this.held !== held) return false;
    held.log = log;
    this.broadcastHistory();
    // 次のルームの作成を受け付けたあとなら、一覧に出すだけにする (作成に失敗したときに見られるように)。
    if (!held.current) return false;
    this.watchExpiry(room);
    return true;
  }

  private detachRoom(): void {
    clearTimeout(this.expiryTimer);
    if (this.held) this.held.current = false;
    this.held = undefined;
  }

  private watchExpiry(room: RoomSession): void {
    clearTimeout(this.expiryTimer);
    const wait = Math.min(Math.max(room.expiresAt - Date.now(), 0), MAX_TIMER_MS);
    this.expiryTimer = setTimeout(() => this.dispatch({ type: "tick", now: Date.now() }), wait);
  }

  /** 操作窓向けの履歴。記録を開けているかも載せる (開けなかったルームは書き出せない)。 */
  private historyEvent(): Extract<ControlEvent, { type: "history" }> {
    const log = this.held?.log;
    return { type: "history", comments: log?.comments() ?? [], exportable: log !== undefined };
  }

  private broadcastHistory(): void {
    const event = this.historyEvent();
    this.deps.emitControl(event);
    this.deps.emitOverlay({ type: "history", comments: event.comments });
  }

  private handleServerEvent(event: ServerEvent): void {
    if (event.type === "reaction") {
      this.deps.emitOverlay({ type: "reaction", counts: event.counts });
      return;
    }
    if (event.type === "quiz-answer") {
      this.quiz.handleAnswer(event);
      return;
    }
    if (event.type === "participants") {
      this.quiz.setParticipants(event.count);
      return;
    }
    if (event.type === "quiz-open-result") {
      this.quiz.handleOpenResult(event);
      return;
    }
    const isSnapshot = event.type === "snapshot";
    const delivered = isSnapshot ? event.comments : [event.comment];
    // 届いた順に 1 件ずつ、封を開け、保存して、ack する (ack は保存が終わってから送るため。封を開けるのは非同期なので、列に並べないと順番が崩れる)。
    // 1 件の失敗 (窓が閉じていて送れない等) で列が止まると、以後のコメントが保存も ack もされない。
    const held = this.held;
    if (!held) return;
    held.queue = held.queue
      .then(() => this.ingest(held, delivered, isSnapshot))
      .catch((error: unknown) => console.error("コメントの処理に失敗しました", error));
  }

  /**
   * 開けない・検証に落ちたコメントは捨てるが、ack には数える (数えないと、サーバーが毎回同じものを送り直し、
   * 後ろのコメントの ack も進まない)。
   */
  private async ingest(
    held: HeldRoom,
    delivered: readonly SealedComment[],
    isSnapshot: boolean,
  ): Promise<void> {
    const log = held.log;
    if (!log) return;
    const opened = await Promise.all(
      delivered.map((sealed) => openComment(sealed, held.keys, held.roomId)),
    );
    const comments = opened.filter((comment): comment is Comment => comment !== null);
    let added: readonly Comment[];
    try {
      added = await log.append(comments);
    } catch (error) {
      console.error(error);
      // 切り替え・終了のあとに失敗した旧ルームの書き込みで、今のルームを保存エラーにしない。
      // 手放している最中も同じ。保存エラーに移すと、終了をもう一度始められてしまう。
      if (held.current && this.state.kind !== "ending") {
        this.dispatch({ type: "storage-failed", message: this.deps.texts.writeFailed });
      }
      return;
    }
    if (!held.current) return;
    this.announce(added, isSnapshot);
    const seq = ackSeq(delivered, held.lastAcked);
    if (seq !== null && this.connection.send({ type: "ack", seq })) held.lastAcked = seq;
  }

  /** 今届いたコメントだけを流す。接続していなかった間のバックログ (snapshot) は流さず、一覧だけに足す。 */
  private announce(added: readonly Comment[], isSnapshot: boolean): void {
    if (added.length === 0) return;
    if (isSnapshot) {
      this.broadcastHistory();
      return;
    }
    for (const comment of added) {
      this.deps.emitControl({ type: "comment", comment });
      this.deps.emitOverlay({ type: "comment", comment });
    }
  }
}

const heldRoom = (room: RoomSession, hostKey: string, keys: RoomKeys): HeldRoom => ({
  roomId: room.roomId,
  hostKey,
  keys,
  log: undefined,
  lastAcked: 0,
  queue: Promise.resolve(),
  current: true,
});

const quizListFailure = (message: string | null): readonly ControlEvent[] =>
  message === null ? [] : [{ type: "quiz-notice", message }];

const userMessage = (error: unknown, fallback: string): string =>
  error instanceof UserFacingError ? error.message : fallback;
