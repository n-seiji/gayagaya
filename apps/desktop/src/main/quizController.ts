import {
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
  QuizOpenResult,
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
 * `quiz-open` を送ってから、サーバーの返事 (`quiz-open-result`) を待つ時間 (ミリ秒)。これを過ぎたら出題は失敗にする。
 * 出題の可否を決めるのはサーバーだけで、返事が来るまでは、会場の画面にも操作窓にも出さない。
 */
export const QUIZ_OPEN_ACK_TIMEOUT_MS = 5_000;

export type QuizControllerDeps = Readonly<{
  texts: MainTexts;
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
  durationMs: number;
  answers: ReadonlyMap<string, QuizAnswer>;
}>;

/** `quiz-open` を送って、サーバーの返事を待っている出題。返事が届くまでは、どこにも表示しない。 */
type PendingOpen = Readonly<{
  id: string;
  input: QuizStartInput;
  durationMs: number;
  /** 送った時刻。画面に出す締め切りは、ここから数える (サーバーの締め切りより遅くならない)。 */
  sentAt: number;
  resolve: (result: QuizOpenResult) => void;
  timeout: ReturnType<typeof setTimeout>;
}>;

/** 答えた順の番号と今の選択肢。番号は集まりの並びで決まり、選び直しても変わらない (`recordAnswer` が並びを保つ)。 */
const crowdOf = (answers: ReadonlyMap<string, QuizAnswer>): readonly QuizCrowdMember[] =>
  [...answers.values()].map(({ choice }, key) => ({ key, choice }));

const notAnsweredOf = (participants: number, answered: number): number =>
  Math.max(0, participants - answered);

const fail = (message: string): Promise<QuizOpenResult> => Promise.resolve({ ok: false, message });

type QuizAnswerEvent = Extract<ServerEvent, { type: "quiz-answer" }>;
type QuizOpenResultEvent = Extract<ServerEvent, { type: "quiz-open-result" }>;

/**
 * クイズの進行 (idle → open → revealed → idle。ホストが頼んだときだけ ranking) と成績を、main のメモリだけで持つ。
 * 問題文・選択肢・正解はここから出ない: サーバーへ送るのは出題 ID、制限時間、締め切りの正解の文字と正解者の順位だけ。
 * 成績はルームごとで、ルームを離れる (`reset`) かアプリを終えると消える。ファイルには書かない (書き出す JSON も変えない)。
 */
export class QuizController {
  private state: QuizState = { kind: "idle" };
  private view: QuizView | null = null;
  private open: OpenQuiz | undefined;
  private pending: PendingOpen | undefined;
  private board: Scoreboard = emptyScoreboard;
  private notice: string | null = null;
  // 最後に届いた、つながっている参加者の数。サーバーは接続した直後と増減のたびに送るので、ここは最新の値になる。
  private participants = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly deps: QuizControllerDeps) {}

  controlEvents(): readonly ControlEvent[] {
    return [
      { type: "quiz", state: this.controlState() },
      { type: "quiz-notice", message: this.notice },
    ];
  }

  /** オーバーレイが読み込み直したときに、今の画面を出し直すためのイベント。出すものが無ければ null。 */
  overlayEvent(): OverlayEvent | null {
    return this.view ? { type: "quiz", view: this.view } : null;
  }

  /**
   * `raw` は操作窓から来た値なので、ここで検証し直す。検証と接続の確認を通ったら `quiz-open` を送り、サーバーの返事を待つ。
   * 出題を開く (画面に出す・締め切りを数える) のは、受理の返事 (`handleOpenResult`) が届いたとき。
   * サーバーが捨てた・返事が無かった・接続が切れた・ルームを離れたときは、失敗で解決する。
   */
  start(raw: unknown): Promise<QuizOpenResult> {
    if (this.open || this.pending) return fail(this.deps.texts.quizAlreadyOpen);
    const parsed = parseQuizInput(raw, this.deps.texts.quizInput);
    if (!parsed.ok) return Promise.resolve(parsed);
    if (!this.deps.isConnected()) return fail(this.deps.texts.quizNotConnected);

    const id = this.deps.newId();
    const durationMs = parsed.input.seconds * 1000;
    const sent = this.deps.send({
      type: "quiz-open",
      quizId: id,
      durationMs,
      choiceCount: parsed.input.choices.length,
    });
    if (!sent) return fail(this.deps.texts.quizSendFailed);

    return new Promise((resolve) => {
      const timeout = setTimeout(
        () => this.failPending(this.deps.texts.quizSendFailed),
        QUIZ_OPEN_ACK_TIMEOUT_MS,
      );
      this.pending = {
        id,
        input: parsed.input,
        durationMs,
        sentAt: this.deps.now(),
        resolve,
        timeout,
      };
      // 画面 (オーバーレイ) は変えず、操作窓とメニューバーにだけ、受理待ちを知らせる。
      this.emitState();
    });
  }

  /** サーバーから届いた、`quiz-open` への返事。待っている出題の ID に合うものだけを扱い、待ちが終わったあとに届いた返事は無視する。 */
  handleOpenResult(event: QuizOpenResultEvent): void {
    const pending = this.pending;
    if (!pending || pending.id !== event.quizId) return;
    if (!event.accepted) {
      this.failPending(this.deps.texts.quizOpenTooSoon);
      return;
    }
    this.takePending();
    this.beginOpen(pending);
    pending.resolve({ ok: true });
  }

  /** ホストの接続が切れた (つなぎ直し中を含む)。返事を待っている出題は、返事が届かないので失敗にする。 */
  connectionLost(): void {
    this.failPending(this.deps.texts.quizSendFailed);
  }

  /**
   * サーバーが受理したので、ここで初めて出題を開く。画面に出す締め切りは、送った時刻から数える
   * (サーバーの締め切りは受理の時刻からで、送った時刻より遅くならないため、答えられないのに残り時間が出ない)。
   * 自動で閉じるタイマーは、受理を知った時刻から数える (サーバーの締め切りより前に閉じない)。
   */
  private beginOpen({ id, input, durationMs, sentAt }: PendingOpen): void {
    this.clearTimer();
    // 問題の一覧を読めなかった知らせは RoomController が直接出していて、ここの notice には無い。変化を見ずに消す。
    this.notice = null;
    this.deps.emitControl({ type: "quiz-notice", message: null });
    const closesAt = sentAt + durationMs;
    this.open = { id, input, closesAt, durationMs, answers: new Map() };
    this.timer = setTimeout(() => this.close(), durationMs + QUIZ_CLOSE_GRACE_MS);
    this.show({ kind: "open", closesAt, durationMs, answerCount: 0 }, this.openView(this.open));
  }

  private takePending(): PendingOpen | undefined {
    const pending = this.pending;
    if (!pending) return undefined;
    clearTimeout(pending.timeout);
    this.pending = undefined;
    return pending;
  }

  /** 待ちを失敗で終える。操作窓は、いま実際に出ている画面の状態へ戻す。 */
  private failPending(message: string | null): void {
    const pending = this.takePending();
    if (!pending) return;
    this.emitState();
    pending.resolve({ ok: false, message });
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
    if (this.open || this.pending) return;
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
    if (this.open || this.pending) return;
    const entries = rankTippers(comments, SUPERCHAT_RANKING_COUNT);
    if (entries.length === 0) return;
    this.showRanking("superchat", entries);
  }

  /** クイズの表示を消す。出題中と受理待ちのあいだは消さない (先に「今すぐ閉じる」で閉じる)。 */
  hide(): void {
    if (this.open || this.pending) return;
    this.expire();
  }

  /** 表示の時間が切れた (自動で消えるタイマー)。受理待ちのあいだも動く。操作窓は受理待ちのまま、戻り先が idle になる。 */
  private expire(): void {
    this.clearTimer();
    this.show({ kind: "idle" }, null);
  }

  /** ルームを離れた。出題も成績も捨てる (サーバーへは何も送らない)。 */
  reset(): void {
    // ルームを離れて捨てるので、知らせるものは無い (次のルームの操作窓に前のルームの失敗を残さない)。
    const discarded = this.takePending();
    this.clearTimer();
    this.open = undefined;
    this.board = emptyScoreboard;
    this.participants = 0;
    this.setNotice(null);
    this.show({ kind: "idle" }, null);
    discarded?.resolve({ ok: false, message: null });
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

    this.timer = setTimeout(() => this.expire(), QUIZ_REVEAL_MS);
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
    this.timer = setTimeout(() => this.expire(), QUIZ_FINAL_RESULTS_MS);
    this.show({ kind: "ranking" }, { phase: "ranking", scope, entries });
  }

  private show(state: QuizState, view: QuizView | null): void {
    this.view = view;
    this.deps.emitOverlay({ type: "quiz", view });
    this.setState(state);
  }

  private setState(state: QuizState): void {
    this.state = state;
    this.emitState();
  }

  /** 操作窓へ流す状態。受理待ちのあいだは opening で、実際に出ている画面の状態 (`this.state`) は裏で持ち続ける。 */
  private controlState(): QuizState {
    return this.pending ? { kind: "opening" } : this.state;
  }

  private emitState(): void {
    this.deps.emitControl({ type: "quiz", state: this.controlState() });
  }

  notify(message: string): void {
    this.setNotice(message);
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
