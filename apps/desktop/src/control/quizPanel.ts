import { QUIZ_CHOICES, QUIZ_CHOICE_MAX_CHARS, QUIZ_QUESTION_MAX_CHARS } from "@gayagaya/shared";
import { parseQuizInput } from "../shared/quizInput";
import type { QuizStartInput, QuizStartResult, QuizState, RoomState } from "../shared/types";
import { button, el } from "./dom";
import { countdownSeconds, quizControls } from "./quizControls";

/** 残り時間の表示を更新する間隔 (ミリ秒)。秒の切り替わりを見逃さない細かさ。 */
const COUNTDOWN_TICK_MS = 250;

export type QuizApi = Readonly<{
  start: (input: QuizStartInput) => Promise<QuizStartResult>;
  closeNow: () => Promise<void>;
  showFinalResults: () => Promise<void>;
  hide: () => Promise<void>;
}>;

export type QuizPanel = Readonly<{
  element: HTMLElement;
  update: (room: RoomState | null, quiz: QuizState, notice: string | null) => void;
}>;

const textInput = (placeholder: string, maxChars: number, label: string): HTMLInputElement => {
  const input = el("input");
  input.type = "text";
  input.placeholder = placeholder;
  input.maxLength = maxChars;
  input.setAttribute("aria-label", label);
  return input;
};

/**
 * 操作窓のクイズ欄。入力欄はルーム欄のように作り直さず、1 つの要素を持ち続ける (コメントが届くたびに入力が消えないように)。
 * 問題文・選択肢・正解は main へ送る入力だけで、ここには戻ってこない。
 */
export const createQuizPanel = (api: QuizApi, onFailure: (error: unknown) => void): QuizPanel => {
  const panel = el("section", "quiz");
  const question = textInput("Question", QUIZ_QUESTION_MAX_CHARS, "Question");
  const choiceInputs = QUIZ_CHOICES.map((letter) =>
    textInput(`Choice ${letter}`, QUIZ_CHOICE_MAX_CHARS, `Choice ${letter}`),
  );
  const radios = QUIZ_CHOICES.map((letter) => {
    const radio = el("input");
    radio.type = "radio";
    radio.name = "quiz-correct";
    radio.value = letter;
    radio.setAttribute("aria-label", `Choice ${letter} is correct`);
    return radio;
  });

  const choices = el("div", "quiz-choices");
  QUIZ_CHOICES.forEach((letter, index) => {
    const row = el("label", "quiz-choice");
    row.append(
      radios[index] as HTMLInputElement,
      el("span", "quiz-letter", letter),
      choiceInputs[index] as HTMLInputElement,
    );
    choices.append(row);
  });

  const error = el("p", "quiz-error");
  // 出題の入力の結果 (error) とは別に持つ。入力し直しで消えず、次の出題まで残る知らせ。
  const notice = el("p", "quiz-error");
  notice.setAttribute("role", "status");
  const hint = el("p", "note");
  const progress = el("p", "quiz-progress");
  let starting = false;
  let current: { room: RoomState | null; quiz: QuizState; notice: string | null } = {
    room: null,
    quiz: { kind: "idle" },
    notice: null,
  };

  const start = button(
    "Start quiz",
    () => {
      const correct = radios.find((radio) => radio.checked)?.value;
      const parsed = parseQuizInput({
        question: question.value,
        choices: choiceInputs.map((input) => input.value),
        correct,
      });
      if (!parsed.ok) {
        error.textContent = parsed.message;
        return;
      }
      error.textContent = "";
      starting = true;
      render();
      void api
        .start(parsed.input)
        .then((result) => {
          if (result.ok) {
            // 次の問題をすぐ書けるよう、出題できたら入力を空にする。
            question.value = "";
            for (const input of choiceInputs) input.value = "";
            for (const radio of radios) radio.checked = false;
          } else {
            error.textContent = result.message;
          }
        })
        .catch(onFailure)
        .finally(() => {
          starting = false;
          render();
        });
    },
    "primary",
  );
  const closeNow = button("Close now", () => void api.closeNow().catch(onFailure));
  const showFinal = button(
    "Show final results",
    () => void api.showFinalResults().catch(onFailure),
  );
  const hide = button("Hide", () => void api.hide().catch(onFailure));

  const actions = el("div", "actions quiz-actions");
  actions.append(closeNow, showFinal, hide);
  panel.append(
    el("h2", undefined, "Quiz"),
    question,
    choices,
    start,
    progress,
    error,
    notice,
    hint,
    actions,
  );

  let ticker: ReturnType<typeof setInterval> | undefined;

  const renderProgress = (): void => {
    const { quiz } = current;
    if (quiz.kind !== "open") {
      progress.textContent = "";
      return;
    }
    const seconds = countdownSeconds(quiz.closesAt, Date.now());
    progress.textContent = `${quiz.answerCount} answered · ${seconds}s left`;
  };

  function render(): void {
    const controls = quizControls(current.room, current.quiz);
    panel.hidden = !controls.visible;
    start.disabled = !controls.canStart || starting;
    closeNow.disabled = !controls.canClose;
    showFinal.disabled = !controls.canShowFinal;
    hide.disabled = !controls.canHide;
    notice.textContent = current.notice ?? "";
    hint.textContent = controls.hint ?? "";
    hint.hidden = controls.hint === null;
    renderProgress();
    if (current.quiz.kind === "open" && ticker === undefined) {
      ticker = setInterval(renderProgress, COUNTDOWN_TICK_MS);
    } else if (current.quiz.kind !== "open" && ticker !== undefined) {
      clearInterval(ticker);
      ticker = undefined;
    }
  }

  render();
  return {
    element: panel,
    update: (room, quiz, quizNotice) => {
      current = { room, quiz, notice: quizNotice };
      render();
    },
  };
};
