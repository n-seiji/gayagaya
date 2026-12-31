import path from "node:path";
import type { Comment, SealedComment, ServerConfig, ServerEvent } from "@gayagaya/shared";
import type {
  ControlEvent,
  OverlayEvent,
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
 * ルームの状態・コメントの記録・サーバーとの接続をひとまとめに持つ、main プロセスの唯一の持ち主。
 * renderer は表示するだけで、鍵にも通信にも触れない。
 */
export class RoomController {
  private state: RoomState = initialRoomState;
  private hostKey: string | undefined;
  private keys: RoomKeys | undefined;
  private log: CommentLog | undefined;
  private lastAcked = 0;
  private ingestQueue: Promise<void> = Promise.resolve();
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
        if (status === "connecting") this.lastAcked = 0;
        this.dispatch({ type: SOCKET_EVENT[status] });
      },
      onUnauthorized: () =>
        this.dispatch({ type: "unauthorized", message: deps.texts.unauthorized }),
      onGone: () => this.dispatch({ type: "gone" }),
      onPolicyViolation: () => this.quiz.serverRejectedQuiz(),
    });
  }

  /** 窓が読み込み終わったときに、今の状態を送り直すためのイベント。 */
  initialControlEvents(): readonly ControlEvent[] {
    return [
      { type: "state", state: this.state },
      { type: "history", comments: this.log?.comments() ?? [] },
      ...this.quiz.controlEvents(),
      this.quizzes.controlEvent(),
      // 壊れた一覧を読めなかった理由は、窓が読み込み直しても見えるように、ここで毎回出す。
      ...quizListFailure(this.quizzes.loadFailure()),
    ];
  }

  initialOverlayEvents(): readonly OverlayEvent[] {
    const quiz = this.quiz.overlayEvent();
    return [{ type: "history", comments: this.log?.comments() ?? [] }, ...(quiz ? [quiz] : [])];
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
    if (!stored) return;
    try {
      this.keys = await restoreRoomKeys(stored.keys);
    } catch (error) {
      console.error(error);
      this.dispatch({ type: "storage-failed", message: this.deps.texts.loadFailed });
      return;
    }
    this.hostKey = stored.hostKey;
    const room = this.sessionOf(stored.room);
    this.dispatch({ type: "restore", room, now: Date.now() });
    await this.attachRoom(room);
    if (this.isConnecting()) this.connect(room);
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
      this.hostKey = created.hostKey;
      this.keys = keys;
      await this.attachRoom(room);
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
    this.connection.stop();
    this.resetQuiz();
    await this.deps.store.clear();
    this.detachRoom();
    this.dispatch({ type: "end" });
    this.deps.emitOverlay({ type: "room-left" });
    this.broadcastHistory();
  }

  /** `rawInput` は操作窓から来た値なので、使う前に検証する。 */
  saveQuiz(rawInput: unknown): Promise<QuizStartResult> {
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
    return this.quizzes.remove(id);
  }

  moveQuiz(id: string, toIndex: unknown): Promise<void> {
    return this.quizzes.move(id, toIndex);
  }

  /** 用意した問題を出す。出題を始められたときだけ「出した」に入れる。 */
  startPreparedQuiz(id: string): QuizStartResult {
    const prepared = this.quizzes.find(id);
    if (!prepared) return { ok: false, message: this.deps.texts.quizGone };
    const result = this.quiz.start(prepared);
    if (result.ok) this.quizzes.markAsked(id);
    return result;
  }

  closeQuizNow(): void {
    this.quiz.closeNow();
  }

  showFinalResults(): void {
    this.quiz.showFinalResults();
  }

  showSuperchatRanking(): void {
    this.quiz.showSuperchatRanking(this.log?.comments() ?? []);
  }

  hideQuiz(): void {
    this.quiz.hide();
  }

  async deleteComment(id: string): Promise<void> {
    await this.log?.remove(id);
    this.broadcastHistory();
  }

  joinUrl(): string | null {
    return roomOf(this.state)?.joinUrl ?? null;
  }

  /** 書き出す内容の元。ルームが無ければ null。 */
  exportSource(): Readonly<{ room: RoomSession; comments: readonly Comment[] }> | null {
    const room = roomOf(this.state);
    return room && this.log ? { room, comments: this.log.comments() } : null;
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
    if (!this.deps.server.ok || this.hostKey === undefined) return;
    this.connection.start({
      serverUrl: this.deps.server.origin,
      roomId: room.roomId,
      hostKey: this.hostKey,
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

  private async attachRoom(room: RoomSession): Promise<void> {
    this.deps.emitOverlay({ type: "room-left" });
    try {
      this.log = await openCommentLog(path.join(this.deps.roomsDir, `${room.roomId}.ndjson`));
    } catch (error) {
      console.error(error);
      this.dispatch({ type: "storage-failed", message: this.deps.texts.writeFailed });
      return;
    }
    this.lastAcked = 0;
    this.broadcastHistory();
    this.watchExpiry(room);
  }

  private detachRoom(): void {
    clearTimeout(this.expiryTimer);
    this.log = undefined;
    this.hostKey = undefined;
    this.keys = undefined;
  }

  private watchExpiry(room: RoomSession): void {
    clearTimeout(this.expiryTimer);
    const wait = Math.min(Math.max(room.expiresAt - Date.now(), 0), MAX_TIMER_MS);
    this.expiryTimer = setTimeout(() => this.dispatch({ type: "tick", now: Date.now() }), wait);
  }

  private broadcastHistory(): void {
    const comments = this.log?.comments() ?? [];
    this.deps.emitControl({ type: "history", comments });
    this.deps.emitOverlay({ type: "history", comments });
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
    const isSnapshot = event.type === "snapshot";
    const delivered = isSnapshot ? event.comments : [event.comment];
    // 届いた順に 1 件ずつ、封を開け、保存して、ack する (ack は保存が終わってから送るため。封を開けるのは非同期なので、列に並べないと順番が崩れる)。
    // 1 件の失敗 (窓が閉じていて送れない等) で列が止まると、以後のコメントが保存も ack もされない。
    this.ingestQueue = this.ingestQueue
      .then(() => this.ingest(delivered, isSnapshot))
      .catch((error: unknown) => console.error("コメントの処理に失敗しました", error));
  }

  /**
   * 開けない・検証に落ちたコメントは捨てるが、ack には数える (数えないと、サーバーが毎回同じものを送り直し、
   * 後ろのコメントの ack も進まない)。
   */
  private async ingest(delivered: readonly SealedComment[], isSnapshot: boolean): Promise<void> {
    const log = this.log;
    const keys = this.keys;
    if (!log || !keys) return;
    const roomId = roomOf(this.state)?.roomId;
    if (roomId === undefined) return;
    const opened = await Promise.all(delivered.map((sealed) => openComment(sealed, keys, roomId)));
    const comments = opened.filter((comment): comment is Comment => comment !== null);
    let added: readonly Comment[];
    try {
      added = await log.append(comments);
    } catch (error) {
      console.error(error);
      this.dispatch({ type: "storage-failed", message: this.deps.texts.writeFailed });
      return;
    }
    if (this.log !== log) return;
    this.announce(added, isSnapshot);
    const seq = ackSeq(delivered, this.lastAcked);
    if (seq !== null && this.connection.send({ type: "ack", seq })) this.lastAcked = seq;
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

const quizListFailure = (message: string | null): readonly ControlEvent[] =>
  message === null ? [] : [{ type: "quiz-notice", message }];

const userMessage = (error: unknown, fallback: string): string =>
  error instanceof UserFacingError ? error.message : fallback;
