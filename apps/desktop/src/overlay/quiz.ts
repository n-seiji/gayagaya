import { QUIZ_CHOICES, type QuizChoice } from "@gayagaya/shared";
import type { QuizRankingEntry, QuizView } from "../shared/types";
import type { SoundEngine } from "./sound/engine";
import { barRatio, countdownLabel, moreWinnersLabel } from "./quizFormat";

/** 残り時間の表示を更新する間隔 (ミリ秒)。 */
const COUNTDOWN_TICK_MS = 200;
const REVEALED_CAPTION = "Correct answer";
const NO_WINNERS_TEXT = "Nobody got it right.";
const NO_RANKING_TEXT = "No correct answers yet.";
const RANKING_TITLE = { top: "Top 5", final: "Final results" } as const;

const node = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const created = document.createElement(tag);
  created.className = className;
  if (text !== undefined) created.textContent = text;
  return created;
};

type OpenView = Extract<QuizView, { phase: "open" }>;
type RevealedView = Extract<QuizView, { phase: "revealed" }>;
type RankingView = Extract<QuizView, { phase: "ranking" }>;

const choiceCell = (letter: QuizChoice, text: string): HTMLElement => {
  const cell = node("div", "quiz-choice");
  cell.dataset.choice = letter;
  cell.append(node("span", "quiz-choice-letter", letter), node("span", "quiz-choice-text", text));
  return cell;
};

const choiceGrid = (choices: readonly string[]): HTMLElement => {
  const grid = node("div", "quiz-choices");
  QUIZ_CHOICES.forEach((letter, index) => grid.append(choiceCell(letter, choices[index] ?? "")));
  return grid;
};

const openCard = (view: OpenView): { card: HTMLElement; countdown: HTMLElement } => {
  const card = node("div", "quiz-card");
  const countdown = node("div", "quiz-countdown");
  card.append(countdown, node("h1", "quiz-question", view.question), choiceGrid(view.choices));
  return { card, countdown };
};

const revealedCard = (view: RevealedView): HTMLElement => {
  const card = node("div", "quiz-card");
  const grid = choiceGrid(view.choices);
  for (const cell of grid.children) {
    const letter = (cell as HTMLElement).dataset.choice as QuizChoice;
    (cell as HTMLElement).classList.add(letter === view.correct ? "is-correct" : "is-wrong");
    const bar = node("span", "quiz-bar");
    bar.style.transform = `scaleX(${barRatio(view.counts[letter], view.counts)})`;
    cell.append(bar, node("span", "quiz-choice-count", String(view.counts[letter])));
  }
  const winners = node("div", "quiz-winners");
  if (view.winners.length === 0) {
    winners.append(node("p", "quiz-winners-empty", NO_WINNERS_TEXT));
  } else {
    const list = node("ol", "quiz-winners-list");
    for (const name of view.winners) list.append(node("li", "quiz-winner", name));
    winners.append(list);
    if (view.moreWinners > 0) {
      winners.append(node("p", "quiz-winners-more", moreWinnersLabel(view.moreWinners)));
    }
  }
  card.append(
    node("p", "quiz-caption", `${REVEALED_CAPTION}: ${view.correct}`),
    node("h1", "quiz-question", view.question),
    grid,
    winners,
  );
  return card;
};

const rankingRow = (entry: QuizRankingEntry): HTMLElement => {
  const row = node("li", "quiz-rank-row");
  row.append(
    node("span", "quiz-rank-number", String(entry.rank)),
    node("span", "quiz-rank-name", entry.name),
    node("span", "quiz-rank-score", `${entry.correctCount} correct`),
  );
  return row;
};

const rankingCard = (view: RankingView): HTMLElement => {
  const card = node("div", "quiz-card");
  card.append(node("h1", "quiz-question", RANKING_TITLE[view.scope]));
  if (view.entries.length === 0) {
    card.append(node("p", "quiz-winners-empty", NO_RANKING_TEXT));
    return card;
  }
  const list = node("ol", "quiz-rank-list");
  for (const entry of view.entries) list.append(rankingRow(entry));
  card.append(list);
  return card;
};

/**
 * クイズの画面。流れるコメントとは別の層で、透明度は掛けない (投影して読めるように)。
 * マウスは取らない (窓ごと素通し)。文字はすべて textContent で入れる (参加者のニックネームを HTML として解釈しない)。
 */
export const createQuizLayer = (
  stage: HTMLElement,
  sound: Pick<SoundEngine, "play" | "startQuizTicks" | "stopQuizTicks">,
): { show: (view: QuizView | null) => void } => {
  const layer = node("div", "quiz-layer");
  layer.setAttribute("aria-hidden", "true");
  layer.hidden = true;
  stage.append(layer);
  let ticker: ReturnType<typeof setInterval> | undefined;

  const stopTicker = (): void => {
    clearInterval(ticker);
    ticker = undefined;
  };

  return {
    show: (view) => {
      stopTicker();
      // 早く閉じたときや取り消したとき、次の画面に変わったときに、予約した秒読みを残さない。
      sound.stopQuizTicks();
      if (view === null) {
        layer.hidden = true;
        layer.replaceChildren();
        return;
      }
      layer.hidden = false;
      if (view.phase === "open") {
        const { card, countdown } = openCard(view);
        const update = (): void => {
          countdown.textContent = countdownLabel(view.closesAt, Date.now());
        };
        update();
        ticker = setInterval(update, COUNTDOWN_TICK_MS);
        layer.replaceChildren(card);
        sound.play("quizOpen");
        // 画面の数字と同じ締め切りから、最後の 5 秒を数える。
        sound.startQuizTicks(view.closesAt);
      } else {
        sound.play(view.phase === "revealed" ? "quizReveal" : "quizRanking");
        layer.replaceChildren(view.phase === "revealed" ? revealedCard(view) : rankingCard(view));
      }
    },
  };
};
