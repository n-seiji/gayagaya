import {
  QUIZ_OPEN_MIN_INTERVAL_MS,
  type Comment,
  quizChoicesFor,
  type HostMessage,
  type QuizChoice,
  type ServerEvent,
} from "@gayagaya/shared";
import { parseQuizInput } from "../shared/quizInput";
import { rankTippers } from "../shared/userTotals";
import type {
  ControlEvent,
  OverlayEvent,
  QuizStartInput,
  QuizStartResult,
  QuizCrowdMember,
  QuizState,
  QuizView,
  RankingEntry,
} from "../shared/types";
import {
  emptyScoreboard,
  rankScoreboard,
  recordAnswer,
  scoreQuiz,
  type QuizAnswer,
  type Scoreboard,
} from "./quizScoring";
import type { MainTexts } from "./texts";

/**
 * 締め切りのあと、ホストが閉じるまで待つ時間 (ミリ秒)。サーバーは自分の時計の締め切りまでの答えを中継するので、
 * 締め切りちょうどに送られた答えがホストに届くまでの分を待つ。これより短いと、回線の遅い人の答えが採点から漏れる。
 * 参加者の端末のカウントダウンはサーバーの締め切りで 0 になるので、結果が出るまでこの分だけ「待ち」が続く。
 * オーバーレイもこのあいだ「締め切り」を出して、観客の最後の動きを見せてから発表する。
 */
export const QUIZ_CLOSE_GRACE_MS = 2_000;
/** 正解・選択肢ごとの人数・正解者の名前を見せる時間。人数の多い会場でも、名前を目で追える長さ。 */
export const QUIZ_REVEAL_MS = 10_000;
/** 最終結果と金額ランキングを見せる時間。ホストが「表示を消す」で先に消せる。 */
export const QUIZ_FINAL_RESULTS_MS = 30_000;
/** 最終結果の人数。 */
const FINAL_RANKING_COUNT = 10;
/** 金額ランキングの人数。 */
const SUPERCHAT_RANKING_COUNT = 5;
/** 発表で名前を並べる正解者の数。超えた分は人数だけ出す。 */
const MAX_WINNER_NAMES = 10;

/**
 * サーバーは前の出題から `QUIZ_OPEN_MIN_INTERVAL_MS` 未満の出題を黙って捨てる。回線の揺れで届く間隔が縮んでも
 * 捨てられないよう、ホスト側ではこの分だけ余分に空ける。
 */
const QUIZ_OPEN_MARGIN_MS = 500;

export type QuizControllerDeps = Readonly<{
  texts: MainTexts;
  /** ホストの WebSocket がつながっているか。出題はつながっているときだけ始められる。 */
  isConnected: () => boolean;
  send: (message: HostMessage) => boolean;
  emitControl: (event: ControlEvent) => void;
  emitOverlay: (event: OverlayEvent) => void;
  now: () => number;
  /** 出題の間隔を測る単調な時計 (ミリ秒)。端末の時計 (`now`) は、合わせ直されると戻る。 */
  monotonicNow: () => number;
  newId: () => string;
}>;

type OpenQuiz = Readonly<{
  id: string;
  input: QuizStartInput;
  closesAt: number;
  durationMs: number;
  answers: ReadonlyMap<string, QuizAnswer>;
}>;

/** 答えた順の番号と今の選択肢。番号は集まりの並びで決まり、選び直しても変わらない (`recordAnswer` が並びを保つ)。 */
const crowdOf = (answers: ReadonlyMap<string, QuizAnswer>): readonly QuizCrowdMember[] =>
  [...answers.values()].map(({ choice }, key) => ({ key, choice }));

const notAnsweredOf = (participants: number, answered: number): number =>
  Math.max(0, participants - answered);

type QuizAnswerEvent = Extract<ServerEvent, { type: "quiz-answer" }>;

/**
 * クイズの進行 (idle → open → revealed → idle。ホストが頼んだときだけ ranking) と成績を、main のメモリだけで持つ。
 * 問題文・選択肢・正解はここから出ない: サーバーへ送るのは出題 ID、制限時間、締め切りの正解の文字と正解者の順位だけ。
 * 成績はルームごとで、ルームを離れる (`reset`) かアプリを終えると消える。ファイルには書かない (書き出す JSON も変えない)。
 */
export class QuizController {
  private state: QuizState = { kind: "idle" };
  private view: QuizView | null = null;
  private open: OpenQuiz | undefined;
  private board: Scoreboard = emptyScoreboard;
  private notice: string | null = null;
  // 最後に届いた、つながっている参加者の数。サーバーは接続した直後と増減のたびに送るので、ここは最新の値になる。
  private participants = 0;
  private lastOpenAt: number | undefined;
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
    if (this.open) return { ok: false, message: this.deps.texts.quizAlreadyOpen };
    const parsed = parseQuizInput(raw, this.deps.texts.quizInput);
    if (!parsed.ok) return parsed;
    if (!this.deps.isConnected()) return { ok: false, message: this.deps.texts.quizNotConnected };
    if (this.openedTooRecently()) return { ok: false, message: this.deps.texts.quizOpenTooSoon };

    const id = this.deps.newId();
    const durationMs = parsed.input.seconds * 1000;
    const sent = this.deps.send({
      type: "quiz-open",
      quizId: id,
      durationMs,
      choiceCount: parsed.input.choices.length,
    });
    if (!sent) return { ok: false, message: this.deps.texts.quizSendFailed };

    this.clearTimer();
    // ショートカットやメニューバーで断った理由は main.ts が直接出していて、ここの notice には無い。変化を見ずに消す。
    this.notice = null;
    this.deps.emitControl({ type: "quiz-notice", message: null });
    const closesAt = this.deps.now() + durationMs;
    this.lastOpenAt = this.deps.monotonicNow();
    this.open = { id, input: parsed.input, closesAt, durationMs, answers: new Map() };
    this.timer = setTimeout(() => this.close(), durationMs + QUIZ_CLOSE_GRACE_MS);
    this.show({ kind: "open", closesAt, durationMs, answerCount: 0 }, this.openView(this.open));
    return { ok: true };
  }

  private openedTooRecently(): boolean {
    return (
      this.lastOpenAt !== undefined &&
      this.deps.monotonicNow() - this.lastOpenAt < QUIZ_OPEN_MIN_INTERVAL_MS + QUIZ_OPEN_MARGIN_MS
    );
  }

  /** サーバーから届いた、つながっている参加者の数。出題中だけ、画面の「まだ答えていない人」を出し直す。 */
  setParticipants(count: number): void {
    if (count === this.participants) return;
    this.participants = count;
    // 発表のあとは動かさない (締め切りの時点の数を見せ続ける)。操作窓の状態は変わらないので、オーバーレイにだけ送る。
    if (!this.open) return;
    this.view = this.openView(this.open);
    this.deps.emitOverlay({ type: "quiz", view: this.view });
  }

  private openView(open: OpenQuiz): QuizView {
    return {
      phase: "open",
      question: open.input.question,
      choices: open.input.choices,
      closesAt: open.closesAt,
      crowd: crowdOf(open.answers),
      notAnswered: notAnsweredOf(this.participants, open.answers.size),
    };
  }

  /** サーバーから届いた答え。出題中の ID に合うものだけを数え、選び直しは最後の答えにする。 */
  handleAnswer(event: QuizAnswerEvent): void {
    const open = this.open;
    if (!open || open.id !== event.quizId) return;
    // サーバーも落とすが、選択肢の数を知らない古いサーバーは落とさないので、ここでも数の外を数えない。
    if (!quizChoicesFor(open.input.choices.length).includes(event.choice)) return;
    const answers = recordAnswer(
      open.answers,
      {
        userId: event.user.id,
        name: event.user.name,
        choice: event.choice,
        elapsedMs: event.elapsedMs,
      },
      open.durationMs,
    );
    if (answers === open.answers) return;
    this.open = { ...open, answers };
    // 人数が変わらない選び直しでも、観客は動くので、画面は毎回出し直す。
    this.show(
      {
        kind: "open",
        closesAt: open.closesAt,
        durationMs: open.durationMs,
        answerCount: answers.size,
      },
      this.openView(this.open),
    );
  }

  /** 締め切りを待たずに閉じる。出題中でなければ何もしない。 */
  closeNow(): void {
    this.close();
  }

  /** 出題中でなければ、通算の上位を最終結果として出す。 */
  showFinalResults(): void {
    if (this.open) return;
    const entries = rankScoreboard(this.board)
      .slice(0, FINAL_RANKING_COUNT)
      .map(({ rank, name, correctCount }) => ({ rank, name, score: correctCount }));
    this.showRanking("final", entries);
  }

  /**
   * 出題中でなければ、スパチャ合計の上位を出す。誰も送っていなければ、空の枠を出さず何もしない。
   * コメントはここでは持たないので、呼ぶ側が (削除を除いた) 記録を渡す。
   */
  showSuperchatRanking(comments: readonly Comment[]): void {
    if (this.open) return;
    const entries = rankTippers(comments, SUPERCHAT_RANKING_COUNT);
    if (entries.length === 0) return;
    this.showRanking("superchat", entries);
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
    this.setNotice(this.deps.texts.quizServerUnsupported);
    this.show({ kind: "idle" }, null);
  }

  /** ルームを離れた。出題も成績も捨てる (サーバーへは何も送らない)。 */
  reset(): void {
    this.clearTimer();
    this.open = undefined;
    this.board = emptyScoreboard;
    this.participants = 0;
    this.lastOpenAt = undefined;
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
      this.setNotice(this.deps.texts.quizResultsNotSent);
    }

    this.timer = setTimeout(() => this.hide(), QUIZ_REVEAL_MS);
    this.show(
      { kind: "revealed" },
      {
        phase: "revealed",
        question: open.input.question,
        choices: open.input.choices,
        correct,
        crowd: crowdOf(open.answers),
        notAnswered: notAnsweredOf(this.participants, open.answers.size),
        winners: outcome.correctAnswers.slice(0, MAX_WINNER_NAMES).map((answer) => answer.name),
        moreWinners: Math.max(0, outcome.correctAnswers.length - MAX_WINNER_NAMES),
      },
    );
  }

  private showRanking(
    scope: Extract<QuizView, { phase: "ranking" }>["scope"],
    entries: readonly RankingEntry[],
  ): void {
    this.clearTimer();
    this.timer = setTimeout(() => this.hide(), QUIZ_FINAL_RESULTS_MS);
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
