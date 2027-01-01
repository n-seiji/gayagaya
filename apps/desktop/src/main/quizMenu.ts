import type { MenuItemConstructorOptions } from "electron";
import { quizControls } from "../control/quizControls";
import { turnEndKind } from "../shared/quizList";
import type { PreparedQuiz, QuizState, RoomState } from "../shared/types";
import { quizAdvance } from "./quizAdvance";
import type { MainTexts } from "./texts";

/** メニューに出す、問題文の先頭の文字数。 */
const EXCERPT_CHARS = 20;

export type QuizMenuInput = Readonly<{
  texts: MainTexts;
  room: RoomState | null;
  quiz: QuizState;
  quizzes: readonly PreparedQuiz[];
  askedIds: readonly string[];
  hasTippers: boolean;
  shortcut: Readonly<{ accelerator: string; registered: boolean }>;
  advance: () => void;
  showFinalResults: () => void;
  showSuperchatRanking: () => void;
  openControlWindow: () => void;
}>;

const excerpt = (question: string): string => {
  const chars = Array.from(question);
  return chars.length > EXCERPT_CHARS ? `${chars.slice(0, EXCERPT_CHARS).join("")}…` : question;
};

/** メニューバーのメニュー。使える・使えないは操作窓のボタンと同じ関数 (`quizControls`、`quizAdvance`) で決める。 */
export const buildQuizMenuTemplate = ({
  texts,
  room,
  quiz,
  quizzes,
  askedIds,
  hasTippers,
  shortcut,
  ...handlers
}: QuizMenuInput): MenuItemConstructorOptions[] => {
  const controls = quizControls(room, quiz, hasTippers);
  const action = quizAdvance(room, quiz, quizzes, askedIds);

  const askedIndex = quizzes.findIndex((item) => item.id === askedIds.at(-1));
  const asked = askedIndex < 0 ? [] : [texts.trayQuestion(askedIndex + 1, quizzes.length)];
  const status = ((): string => {
    switch (quiz.kind) {
      case "opening":
        return texts.trayOpening;
      case "open":
        return [...asked, texts.trayOpen].join(" ");
      case "revealed":
        return [...asked, texts.trayRevealed].join(" ");
      case "ranking":
        return texts.trayRanking;
      case "idle":
        if (controls.hint !== null) return texts.trayDisconnected;
        if (quizzes.length === 0) return texts.trayNoQuestions;
        if (action?.kind === "start") {
          return texts.trayNext(
            texts.trayQuestion(quizzes.indexOf(action.quiz) + 1, quizzes.length),
          );
        }
        return turnEndKind(quizzes, askedIds) === "all-asked"
          ? texts.trayAllAsked
          : texts.trayEndOfList;
    }
  })();

  const advanceLabel =
    action?.kind === "start"
      ? texts.trayStart(excerpt(action.quiz.question))
      : action?.kind === "close"
        ? texts.trayClose
        : texts.trayAdvanceIdle;

  return [
    { label: status, enabled: false },
    {
      label: advanceLabel,
      enabled: action !== null,
      click: handlers.advance,
      // キーは見せるだけ。押したときは、全体のショートカットが動かす。
      ...(shortcut.registered && {
        accelerator: shortcut.accelerator,
        registerAccelerator: false,
      }),
    },
    { type: "separator" },
    {
      label: texts.trayShowFinal,
      enabled: controls.canShowFinal,
      click: handlers.showFinalResults,
    },
    {
      label: texts.trayShowTippers,
      enabled: controls.canShowTippers,
      click: handlers.showSuperchatRanking,
    },
    { type: "separator" },
    { label: texts.trayOpenControl, click: handlers.openControlWindow },
  ];
};
