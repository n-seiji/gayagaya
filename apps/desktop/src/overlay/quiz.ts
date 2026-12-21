import { formatAmount, quizChoicesFor, type QuizChoice } from "@gayagaya/shared";
import type { RankingEntry, QuizView } from "../shared/types";
import type { SoundEngine } from "./sound/engine";
import { createCrowdView, type Lobby } from "./quizCrowdView";
import { countdownLabel } from "./quizFormat";
import { rankStyle, type Crown } from "./rankStyle";
import { t } from "./texts";

/** 残り時間の表示を更新する間隔 (ミリ秒)。 */
const COUNTDOWN_TICK_MS = 200;
/** これを超える行数のときは、行を詰めて小さくする。 */
const DENSE_RANKING_ROWS = 5;
const RANKING_TITLE = { final: t.quizFinal, superchat: t.tippersTitle } as const;
const RANKING_SCORE = {
  final: t.quizCorrectCount,
  superchat: formatAmount,
} as const;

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

/** 人数の数字は観客の層が書き込む。文字と人数は上、観客は枠の下に立つ。 */
const choiceCell = (letter: QuizChoice, text: string): HTMLElement => {
  const cell = node("div", "quiz-choice");
  cell.dataset.choice = letter;
  cell.append(
    node("span", "quiz-choice-letter", letter),
    node("span", "quiz-choice-text", text),
    node("span", "quiz-choice-count", "0"),
  );
  return cell;
};

const choiceGrid = (choices: readonly string[]): HTMLElement => {
  const grid = node("div", "quiz-choices");
  // 選択肢の数 (2〜4) だけ、A から順に並べる。
  quizChoicesFor(choices.length).forEach((letter, index) =>
    grid.append(choiceCell(letter, choices[index] ?? "")),
  );
  return grid;
};

/** 札の下の帯。文字の右に、まだ答えていない人が立つ (人は観客の層が描く)。 */
const lobbyStrip = (): HTMLElement => {
  const strip = node("div", "quiz-lobby");
  strip.append(node("span", "quiz-lobby-label"));
  return strip;
};

const lobbyOf = (card: HTMLElement): Lobby => ({
  strip: card.querySelector<HTMLElement>(".quiz-lobby") as HTMLElement,
  label: card.querySelector<HTMLElement>(".quiz-lobby-label") as HTMLElement,
});

const openCard = (view: OpenView): { card: HTMLElement; countdown: HTMLElement } => {
  const card = node("div", "quiz-card");
  const countdown = node("div", "quiz-countdown");
  card.append(
    countdown,
    node("h1", "quiz-question", view.question),
    choiceGrid(view.choices),
    lobbyStrip(),
  );
  return { card, countdown };
};

const cellsOf = (card: HTMLElement): HTMLElement[] => [
  ...card.querySelectorAll<HTMLElement>(".quiz-choice"),
];
const countsOf = (cells: readonly HTMLElement[]): HTMLElement[] =>
  cells.map((cell) => cell.querySelector<HTMLElement>(".quiz-choice-count") as HTMLElement);

const revealedCard = (view: RevealedView): HTMLElement => {
  const card = node("div", "quiz-card");
  const grid = choiceGrid(view.choices);
  for (const cell of grid.children) {
    const letter = (cell as HTMLElement).dataset.choice as QuizChoice;
    (cell as HTMLElement).classList.add(letter === view.correct ? "is-correct" : "is-wrong");
  }
  const winners = node("div", "quiz-winners");
  if (view.winners.length === 0) {
    winners.append(node("p", "quiz-winners-empty", t.quizNobodyRight));
  } else {
    const list = node("ol", "quiz-winners-list");
    for (const name of view.winners) list.append(node("li", "quiz-winner", name));
    winners.append(list);
    if (view.moreWinners > 0) {
      winners.append(node("p", "quiz-winners-more", t.quizMoreWinners(view.moreWinners)));
    }
  }
  card.append(
    node("p", "quiz-caption", t.quizCorrectAnswer(view.correct)),
    node("h1", "quiz-question", view.question),
    grid,
    lobbyStrip(),
    winners,
  );
  return card;
};

const SVG_NS = "http://www.w3.org/2000/svg";
const CROWN_PATH = "M3 18h18v2H3zM3 7l4.5 4L12 4l4.5 7L21 7l-2 10H5z";

/** 絵文字は環境で見た目が変わるので、王冠は SVG で描き、色だけで金銀銅を分ける。 */
const crownIcon = (crown: Crown): SVGElement => {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("quiz-rank-crown", `quiz-rank-crown--${crown}`);
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", CROWN_PATH);
  svg.append(path);
  return svg;
};

const rankingRow = (entry: RankingEntry, scope: RankingView["scope"]): HTMLElement => {
  const { crown, scale } = rankStyle(entry.rank);
  const row = node("li", "quiz-rank-row");
  row.style.setProperty("--rank-scale", String(scale));
  if (entry.rank === 1) row.classList.add("quiz-rank-row--first");
  const crownSlot = node("span", "quiz-rank-crown-slot");
  if (crown) crownSlot.append(crownIcon(crown));
  row.append(
    crownSlot,
    node("span", "quiz-rank-number", String(entry.rank)),
    node("span", "quiz-rank-name", entry.name),
    node("span", "quiz-rank-score", RANKING_SCORE[scope](entry.score)),
  );
  return row;
};

const rankingCard = (view: RankingView): HTMLElement => {
  const card = node("div", "quiz-card");
  card.append(node("h1", "quiz-question", RANKING_TITLE[view.scope]));
  if (view.entries.length === 0) {
    card.append(node("p", "quiz-winners-empty", t.quizNoRanking));
    return card;
  }
  const list = node("ol", "quiz-rank-list");
  // 10 人は 5 人と同じ大きさでは 92vh に収まらないので、人数が多いときは基準の文字を小さくする。
  if (view.entries.length > DENSE_RANKING_ROWS) list.classList.add("quiz-rank-list--dense");
  for (const entry of view.entries) list.append(rankingRow(entry, view.scope));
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
  const crowd = createCrowdView();
  // いま出している出題中の画面。同じ出題の人数だけが変わったときに、札を作り直さず観客だけ動かすため。
  let shownOpen: OpenView | null = null;
  let shownPhase: QuizView["phase"] | null = null;

  const stopTicker = (): void => {
    clearInterval(ticker);
    ticker = undefined;
  };

  return {
    show: (view) => {
      // 答えが届くたびに、同じ出題の画面が観客だけ変わって届く。札・秒読み・音には触らない。
      if (
        view?.phase === "open" &&
        shownOpen &&
        shownOpen.closesAt === view.closesAt &&
        shownOpen.question === view.question
      ) {
        shownOpen = view;
        crowd.update(view.crowd, view.notAnswered, null);
        return;
      }
      stopTicker();
      // 早く閉じたときや取り消したとき、次の画面に変わったときに、予約した秒読みを残さない。
      sound.stopQuizTicks();
      // 出題中から発表へは、同じ観客がそのまま立ち続ける。それ以外は、観客を全員下げる。
      const keepCrowd = view?.phase === "revealed" && shownPhase === "open";
      if (!keepCrowd) crowd.stop();
      shownOpen = view?.phase === "open" ? view : null;
      shownPhase = view?.phase ?? null;
      if (view === null) {
        layer.hidden = true;
        layer.replaceChildren();
        return;
      }
      layer.hidden = false;
      if (view.phase === "open") {
        const { card, countdown } = openCard(view);
        const update = (): void => {
          countdown.textContent = countdownLabel(view.closesAt, Date.now(), t.quizTimesUp);
        };
        update();
        ticker = setInterval(update, COUNTDOWN_TICK_MS);
        layer.replaceChildren(card);
        const cells = cellsOf(card);
        crowd.mount(card, cells, countsOf(cells), lobbyOf(card));
        crowd.update(view.crowd, view.notAnswered, null);
        sound.play("quizOpen");
        // 画面の数字と同じ締め切りから、最後の 5 秒を数える。
        sound.startQuizTicks(view.closesAt);
      } else {
        sound.play(view.phase === "revealed" ? "quizReveal" : "quizRanking");
        if (view.phase === "revealed") {
          const card = revealedCard(view);
          layer.replaceChildren(card);
          const cells = cellsOf(card);
          crowd.mount(card, cells, countsOf(cells), lobbyOf(card));
          crowd.update(view.crowd, view.notAnswered, view.correct);
        } else {
          layer.replaceChildren(rankingCard(view));
        }
      }
    },
  };
};
