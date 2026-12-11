import {
  QUIZ_DURATION_MS,
  type HostMessage,
  type QuizChoice,
  type ServerEvent,
} from "@gayagaya/shared";
import { parseQuizInput } from "../shared/quizInput";
import type {
  ControlEvent,
  OverlayEvent,
  QuizStartInput,
  QuizStartResult,
  QuizState,
  QuizView,
} from "../shared/types";
import {
  emptyScoreboard,
  rankScoreboard,
  recordAnswer,
  scoreQuiz,
  type QuizAnswer,
  type Scoreboard,
} from "./quizScoring";

/**
 * 締め切りのあと、ホストが閉じるまで待つ時間 (ミリ秒)。サーバーは自分の時計の締め切りまでの答えを中継するので、
 * 締め切りちょうどに送られた答えがホストに届くまでの分を待つ。これより短いと、回線の遅い人の答えが採点から漏れる。
 * 参加者の端末のカウントダウンはサーバーの締め切りで 0 になるので、結果が出るまでこの分だけ「待ち」が続く。
 */
export const QUIZ_CLOSE_GRACE_MS = 1_000;
/** 正解・選択肢ごとの人数・正解者の名前を見せる時間。人数の多い会場でも、名前を目で追える長さ。 */
export const QUIZ_REVEAL_MS = 10_000;
/** 発表のあとに、通算の上位を見せる時間。 */
export const QUIZ_RANKING_MS = 10_000;
/** 最終結果を見せる時間。ホストが「表示を消す」で先に消せる。 */
export const QUIZ_FINAL_RESULTS_MS = 30_000;
/** 発表のあとに出す順位の人数。 */
const TOP_RANKING_COUNT = 5;
/** 最終結果の人数。 */
const FINAL_RANKING_COUNT = 10;
/** 発表で名前を並べる正解者の数。超えた分は人数だけ出す。 */
const MAX_WINNER_NAMES = 10;

const NOT_CONNECTED_MESSAGE = "Connect to the room before you start a quiz.";
const SEND_FAILED_MESSAGE = "Couldn't reach the server. Try again in a moment.";
const ALREADY_OPEN_MESSAGE = "A quiz is already running.";
const RESULTS_NOT_SENT_MESSAGE = "Couldn't send the results to phones. The connection was down.";
const SERVER_UNSUPPORTED_MESSAGE = "This server doesn't support quizzes yet. Update the server.";

export type QuizControllerDeps = Readonly<{
  /** ホストの WebSocket がつながっているか。出題はつながっているときだけ始められる。 */
  isConnected: () => boolean;
  send: (message: HostMessage) => boolean;
  emitControl: (event: ControlEvent) => void;
  emitOverlay: (event: OverlayEvent) => void;
  now: () => number;
  newId: () => string;
}>;

type OpenQuiz = Readonly<{
  id: string;
  input: QuizStartInput;
  closesAt: number;
  answers: ReadonlyMap<string, QuizAnswer>;
}>;

type QuizAnswerEvent = Extract<ServerEvent, { type: "quiz-answer" }>;

/**
 * クイズの進行 (idle → open → revealed → ranking → idle) と成績を、main のメモリだけで持つ。
 * 問題文・選択肢・正解はここから出ない: サーバーへ送るのは出題 ID、制限時間、締め切りの正解の文字と正解者の順位だけ。
 * 成績はルームごとで、ルームを離れる (`reset`) かアプリを終えると消える。ファイルには書かない (書き出す JSON も変えない)。
 */
export class QuizController {
  private state: QuizState = { kind: "idle" };
  private view: QuizView | null = null;
  private open: OpenQuiz | undefined;
  private board: Scoreboard = emptyScoreboard;
  private notice: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly deps: QuizControllerDeps) {}

  controlEvents(): readonly ControlEvent[] {
    return [
      { type: "quiz", state: this.state },
      { type: "quiz-notice", message: this.notice },
    ];
  }

  /** オーバーレイが読み込み直したときに、今の画面を出し直すためのイベント。出すものが無ければ null。 */
  overlayEvent(): OverlayEvent | null {
    return this.view ? { type: "quiz", view: this.view } : null;
  }

  /** `raw` は操作窓から来た値なので、ここで検証し直す。 */
  start(raw: unknown): QuizStartResult {
    if (this.open) return { ok: false, message: ALREADY_OPEN_MESSAGE };
    const parsed = parseQuizInput(raw);
    if (!parsed.ok) return parsed;
    if (!this.deps.isConnected()) return { ok: false, message: NOT_CONNECTED_MESSAGE };

    const id = this.deps.newId();
    const sent = this.deps.send({ type: "quiz-open", quizId: id, durationMs: QUIZ_DURATION_MS });
    if (!sent) return { ok: false, message: SEND_FAILED_MESSAGE };

    this.clearTimer();
    this.setNotice(null);
    const closesAt = this.deps.now() + QUIZ_DURATION_MS;
    this.open = { id, input: parsed.input, closesAt, answers: new Map() };
    this.timer = setTimeout(() => this.close(), QUIZ_DURATION_MS + QUIZ_CLOSE_GRACE_MS);
    this.show(
      { kind: "open", closesAt, answerCount: 0 },
      {
        phase: "open",
        question: parsed.input.question,
        choices: parsed.input.choices,
        closesAt,
      },
    );
    return { ok: true };
  }

  /** サーバーから届いた答え。出題中の ID に合うものだけを、最初の 1 回だけ数える。 */
  handleAnswer(event: QuizAnswerEvent): void {
    const open = this.open;
    if (!open || open.id !== event.quizId) return;
    const answers = recordAnswer(
      open.answers,
      {
        userId: event.user.id,
        name: event.user.name,
        choice: event.choice,
        elapsedMs: event.elapsedMs,
      },
      QUIZ_DURATION_MS,
    );
    if (answers === open.answers) return;
    this.open = { ...open, answers };
    this.setState({ kind: "open", closesAt: open.closesAt, answerCount: answers.size });
  }

  /** 締め切りを待たずに閉じる。出題中でなければ何もしない。 */
  closeNow(): void {
    this.close();
  }

  /** 出題中でなければ、通算の上位を最終結果として出す。 */
  showFinalResults(): void {
    if (this.open) return;
    this.showRanking("final");
  }

  /** クイズの表示を消す。出題中は消さない (先に「今すぐ閉じる」で閉じる)。 */
  hide(): void {
    if (this.open) return;
    this.clearTimer();
    this.show({ kind: "idle" }, null);
  }

  /**
   * サーバーが出題を受け付けず接続を閉じた (クイズに対応していない古いサーバー)。出題中なら取り消す。
   * 参加者には何も届いていないので、結果は送らず、成績にも数えない。再接続はこれまでどおり別に進む。
   */
  serverRejectedQuiz(): void {
    if (!this.open) return;
    this.clearTimer();
    this.open = undefined;
    this.setNotice(SERVER_UNSUPPORTED_MESSAGE);
    this.show({ kind: "idle" }, null);
  }

  /** ルームを離れた。出題も成績も捨てる (サーバーへは何も送らない)。 */
  reset(): void {
    this.clearTimer();
    this.open = undefined;
    this.board = emptyScoreboard;
    this.setNotice(null);
    this.show({ kind: "idle" }, null);
  }

  private close(): void {
    const open = this.open;
    if (!open) return;
    this.clearTimer();
    this.open = undefined;
    const correct: QuizChoice = open.input.correct;
    const outcome = scoreQuiz(this.board, open.answers, correct);
    this.board = outcome.board;
    const sent = this.deps.send({
      type: "quiz-close",
      quizId: open.id,
      correct,
      results: [...outcome.results],
    });
    // 送れなくても、会場の画面の発表は進める。参加者の端末は、結果が届かないまま一定時間で待ちをやめる。
    // 送り直さない: 接続が戻ったときには、参加者の待ちはもう終わっている。ホストには知らせだけ出す。
    if (!sent) {
      console.error("クイズの結果をサーバーへ送れませんでした");
      this.setNotice(RESULTS_NOT_SENT_MESSAGE);
    }

    this.timer = setTimeout(() => this.showRanking("top"), QUIZ_REVEAL_MS);
    this.show(
      { kind: "revealed" },
      {
        phase: "revealed",
        question: open.input.question,
        choices: open.input.choices,
        correct,
        counts: outcome.counts,
        winners: outcome.correctAnswers.slice(0, MAX_WINNER_NAMES).map((answer) => answer.name),
        moreWinners: Math.max(0, outcome.correctAnswers.length - MAX_WINNER_NAMES),
      },
    );
  }

  /** 発表のあとの上位 (正解者がまだ誰もいなければ出さずに閉じる) と、最終結果。 */
  private showRanking(scope: "top" | "final"): void {
    this.clearTimer();
    const limit = scope === "top" ? TOP_RANKING_COUNT : FINAL_RANKING_COUNT;
    const entries = rankScoreboard(this.board)
      .slice(0, limit)
      .map(({ rank, name, correctCount }) => ({ rank, name, correctCount }));
    if (scope === "top" && entries.length === 0) {
      this.show({ kind: "idle" }, null);
      return;
    }
    const displayMs = scope === "top" ? QUIZ_RANKING_MS : QUIZ_FINAL_RESULTS_MS;
    this.timer = setTimeout(() => this.hide(), displayMs);
    this.show({ kind: "ranking" }, { phase: "ranking", scope, entries });
  }

  private show(state: QuizState, view: QuizView | null): void {
    this.view = view;
    this.deps.emitOverlay({ type: "quiz", view });
    this.setState(state);
  }

  private setState(state: QuizState): void {
    this.state = state;
    this.deps.emitControl({ type: "quiz", state });
  }

  private setNotice(message: string | null): void {
    if (this.notice === message) return;
    this.notice = message;
    this.deps.emitControl({ type: "quiz-notice", message });
  }

  private clearTimer(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
