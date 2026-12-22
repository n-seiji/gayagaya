import { quizChoicesFor, type ParticipantEvent, type QuizChoice } from "@gayagaya/shared";
import { appendAll, element, prefersReducedMotion } from "./dom";
import { t } from "./texts";
import {
  initialQuizUi,
  reduceQuizUi,
  remainingSeconds,
  type QuizUi,
  type QuizUiAction,
} from "./quizState";

/** 残り時間の表示を更新する間隔 (ミリ秒)。 */
const TICK_MS = 250;
/** 正解したときに端末を震わせる長さ (ミリ秒)。リアクションの 10 より長く、手に気づく強さ。 */
const VIBRATE_MS = 120;
const CONFETTI_COUNT = 36;
const CONFETTI_COLORS = ["#ffcb3d", "#4fd1a0", "#ffffff", "#ff958a", "#68dec5"] as const;
const CONFETTI_MS_RANGE = { min: 1100, max: 1900 } as const;

export type QuizPanel = Readonly<{
  element: HTMLElement;
  handleEvent: (event: ParticipantEvent) => void;
  /** 送れる状態か。閉じているあいだは、ボタンを押せなくして理由を見せる。 */
  setConnected: (connected: boolean) => void;
  stop: () => void;
}>;

type Deps = Readonly<{
  /** 送れたら true。 */
  sendAnswer: (quizId: string, choice: QuizChoice) => boolean;
}>;

/** 紙吹雪。DOM の小片を上から落とす。動きを減らす設定では出さない。 */
const burstConfetti = (host: HTMLElement): void => {
  if (prefersReducedMotion()) return;
  const layer = element("div", "quiz-confetti");
  layer.setAttribute("aria-hidden", "true");
  for (let i = 0; i < CONFETTI_COUNT; i += 1) {
    const piece = element("span", "quiz-confetti-piece");
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.background =
      CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)] ?? "#ffffff";
    const drift = (Math.random() - 0.5) * 120;
    const duration =
      CONFETTI_MS_RANGE.min + Math.random() * (CONFETTI_MS_RANGE.max - CONFETTI_MS_RANGE.min);
    piece.animate(
      [
        { transform: "translate(0, -12px) rotate(0deg)", opacity: 1 },
        { transform: `translate(${drift}px, 260px) rotate(${Math.random() * 720}deg)`, opacity: 0 },
      ],
      { duration, easing: "ease-in", fill: "forwards", delay: Math.random() * 300 },
    );
    layer.appendChild(piece);
  }
  host.appendChild(layer);
  window.setTimeout(() => layer.remove(), CONFETTI_MS_RANGE.max + 400);
};

/**
 * クイズの答えの欄。出題が来たら投稿フォームの上に出て、答える → 待つ → 結果、と進む。
 * 問題文と選択肢の文面は、この欄には届かない (サーバーも持たない) ので、選択肢の数だけ A から順にボタンを置く。
 * 結果はこの人の分だけが届く。サーバーが渡した文字列は textContent だけで描く。
 */
export const createQuizPanel = ({ sendAnswer }: Deps): QuizPanel => {
  const root = element("section", "quiz-panel");
  root.hidden = true;
  root.setAttribute("aria-live", "polite");
  let ui: QuizUi = initialQuizUi;
  let connected = false;
  let drawn = "";
  let live: Readonly<{
    countdown?: HTMLElement;
    fill?: HTMLElement;
    status?: HTMLElement;
    picked?: HTMLElement;
    buttons: readonly HTMLButtonElement[];
  }> = { buttons: [] };

  const dispatch = (action: QuizUiAction): void => {
    const before = ui;
    ui = reduceQuizUi(ui, action, Date.now());
    if (before.kind !== "result" && ui.kind === "result" && ui.you) navigator.vibrate?.(VIBRATE_MS);
    render();
  };

  const timerRow = (): HTMLElement => {
    const row = element("div", "quiz-timer");
    const track = element("div", "quiz-timer-track");
    const fill = element("div", "quiz-timer-fill");
    track.appendChild(fill);
    const countdown = element("span", "quiz-countdown");
    appendAll(row, track, countdown);
    live = { ...live, countdown, fill };
    return row;
  };

  /** 出題中の欄。選ぶ状態と答え済みの状態で同じボタンを使い回し、答えるたびに作り直さない (押している指の下のボタンが入れ替わらないように)。 */
  const open = (state: Extract<QuizUi, { kind: "choosing" | "answered" }>): HTMLElement[] => {
    const grid = element("div", "quiz-answers");
    const buttons = quizChoicesFor(state.choiceCount).map((letter) => {
      const button = element("button", "quiz-answer", letter);
      button.type = "button";
      button.dataset.choice = letter;
      button.setAttribute("aria-label", t.quizAnswerLabel(letter));
      button.addEventListener("click", () => {
        // 選んでいるものをもう一度押しても送らない。
        if (ui.kind === "answered" && ui.choice === letter) return;
        if (sendAnswer(state.quizId, letter)) dispatch({ type: "answered", choice: letter });
      });
      grid.appendChild(button);
      return button;
    });
    const picked = element("p", "quiz-picked");
    const status = element("p", "quiz-status");
    live = { ...live, buttons, status, picked };
    return [picked, timerRow(), grid, status];
  };

  const result = (state: Extract<QuizUi, { kind: "result" }>): HTMLElement[] => {
    const dismiss = element("button", "quiz-dismiss", t.quizDismiss);
    dismiss.type = "button";
    if (!state.you) {
      return [element("p", "quiz-answer-was", t.quizAnswerWas(state.correct)), dismiss];
    }
    const lines = [
      element("p", "quiz-correct", t.quizCorrect),
      element("p", "quiz-rank", t.quizRank(state.you.rank)),
    ];
    if (state.you.streak >= 2)
      lines.push(element("p", "quiz-streak", t.quizStreak(state.you.streak)));
    return [...lines, dismiss];
  };

  /** 状態が変わったときだけ作り直す。時間の表示とボタンの使えるかは、`refresh` が毎回合わせる。 */
  function render(): void {
    root.hidden = ui.kind === "none";
    const key =
      ui.kind === "none"
        ? "none"
        : ui.kind === "result"
          ? `result:${ui.quizId}`
          : `open:${ui.quizId}`;
    if (key !== drawn) {
      const wasResult = drawn.startsWith("result");
      drawn = key;
      live = { buttons: [] };
      root.className = `quiz-panel${ui.kind === "result" ? (ui.you ? " is-correct" : " is-quiet") : ""}`;
      if (ui.kind === "none") root.replaceChildren();
      else {
        const body = ui.kind === "result" ? result(ui) : open(ui);
        const title = ui.kind === "result" ? [] : [element("h2", "quiz-title", t.quizTitle)];
        root.replaceChildren(...title, ...body);
        if (ui.kind === "result" && ui.you && !wasResult) burstConfetti(root);
      }
    }
    refresh();
  }

  function refresh(): void {
    if (ui.kind !== "choosing" && ui.kind !== "answered") return;
    const now = Date.now();
    const seconds = remainingSeconds(ui.deadlineAt, now);
    const timesUp = seconds === 0;
    if (live.countdown) live.countdown.textContent = t.quizSeconds(seconds);
    if (live.fill) {
      const ratio = Math.min(1, Math.max(0, (ui.deadlineAt - now) / ui.durationMs));
      live.fill.style.transform = `scaleX(${ratio})`;
    }
    const chosen = ui.kind === "answered" ? ui.choice : null;
    for (const button of live.buttons) {
      button.disabled = !connected || timesUp;
      const isChosen = button.dataset.choice === chosen;
      button.setAttribute("aria-pressed", String(isChosen));
      button.classList.toggle("is-chosen", isChosen);
    }
    if (live.picked) {
      live.picked.textContent = chosen ? t.quizPicked(chosen) : "";
      live.picked.hidden = !chosen;
    }
    if (live.status) {
      live.status.textContent = !connected
        ? t.quizOffline
        : timesUp
          ? t.quizTimesUp
          : chosen
            ? t.quizChangeHint
            : t.quizPickHint;
    }
  }

  const timer = window.setInterval(() => dispatch({ type: "tick" }), TICK_MS);
  // 結果は、どこをタップしても閉じる (閉じるボタンのクリックもここへ届く)。
  root.addEventListener("click", () => {
    if (ui.kind === "result") dispatch({ type: "dismiss" });
  });

  return {
    element: root,
    handleEvent: (event) => dispatch({ type: "event", event }),
    setConnected: (value) => {
      connected = value;
      refresh();
    },
    stop: () => window.clearInterval(timer),
  };
};
