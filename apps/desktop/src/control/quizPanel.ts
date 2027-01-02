import {
  QUIZ_CHOICES,
  QUIZ_CHOICE_MAX_CHARS,
  QUIZ_MAX_CHOICES,
  QUIZ_MIN_CHOICES,
  QUIZ_QUESTION_MAX_CHARS,
  quizChoicesFor,
} from "@gayagaya/shared";
import { removeChoice } from "./choiceEdit";
import {
  QUIZ_SECONDS_DEFAULT,
  QUIZ_SECONDS_MAX,
  QUIZ_SECONDS_MIN,
  parseQuizInput,
} from "../shared/quizInput";
import { QUIZ_ADVANCE_KEYS } from "../shared/quizShortcut";
import { quizPrompt } from "../shared/quizPrompt";
import { dropIndex, trackOpenId, turnEndKind, turnQuiz } from "../shared/quizList";
import type {
  PreparedQuiz,
  QuizOpenResult,
  QuizStartResult,
  QuizState,
  RoomState,
  SaveQuizInput,
} from "../shared/types";
import { button, el } from "./dom";
import { countdownSeconds, quizControls } from "./quizControls";
import { locale, t } from "./texts";

/** 行の取っ手から始めたドラッグだけを受けるための印。ほかのドラッグ (ファイルや文字列) は受けない。 */
const DRAG_TYPE = "application/x-gayagaya-quiz";

/** 「コピーしました」を出しておく時間 (ミリ秒)。 */
const COPIED_FEEDBACK_MS = 2000;

/** 残り時間の表示を更新する間隔 (ミリ秒)。秒の切り替わりを見逃さない細かさ。 */
const COUNTDOWN_TICK_MS = 250;

export type QuizApi = Readonly<{
  save: (input: SaveQuizInput) => Promise<QuizStartResult>;
  importQuizzes: (text: string) => Promise<QuizStartResult>;
  setAllSeconds: (seconds: number) => Promise<QuizStartResult>;
  remove: (id: string) => Promise<void>;
  move: (id: string, toIndex: number) => Promise<void>;
  start: (id: string) => Promise<QuizOpenResult>;
  closeNow: () => Promise<void>;
  showFinalResults: () => Promise<void>;
  showSuperchatRanking: () => Promise<void>;
  hide: () => Promise<void>;
}>;

export type QuizPanelView = Readonly<{
  room: RoomState | null;
  quiz: QuizState;
  notice: string | null;
  quizzes: readonly PreparedQuiz[];
  askedIds: readonly string[];
  /** スパチャした人 (合計が 0 でない人) がいるか。金額ランキングを出せるかの条件。 */
  hasTippers: boolean;
  /** 全体のショートカットを登録できたか。分からないあいだは null で、案内を出さない。 */
  shortcutRegistered: boolean | null;
}>;

export type QuizPanel = Readonly<{
  element: HTMLElement;
  update: (view: QuizPanelView) => void;
}>;

const textInput = (placeholder: string, maxChars: number, label: string): HTMLInputElement => {
  const input = el("input");
  input.type = "text";
  input.placeholder = placeholder;
  input.maxLength = maxChars;
  input.setAttribute("aria-label", label);
  return input;
};

const secondsInput = (label: string): HTMLInputElement => {
  const input = el("input", "quiz-seconds-input");
  input.type = "number";
  input.min = String(QUIZ_SECONDS_MIN);
  input.max = String(QUIZ_SECONDS_MAX);
  input.step = "1";
  input.value = String(QUIZ_SECONDS_DEFAULT);
  input.setAttribute("aria-label", label);
  return input;
};

const iconButton = (
  glyph: string,
  label: string,
  onClick: () => void,
  className = "quiz-icon",
): HTMLButtonElement => {
  const node = button(glyph, onClick, className);
  node.setAttribute("aria-label", label);
  return node;
};

/**
 * 操作窓のクイズ欄。用意した問題の一覧と、行の場で開く編集欄。一覧は main が持ち、ここは表示と操作だけ。
 * 問題文・選択肢・正解は、編集のために main から戻ってくる (この窓の中だけ。サーバーへは出題のたびの ID と制限時間しか行かない)。
 * 一覧が変わるたびに行は作り直すが、編集欄・進行の表示・ボタンは 1 つの要素を持ち続ける (コメントが届くたびに入力が消えないように)。
 */
export const createQuizPanel = (api: QuizApi, onFailure: (error: unknown) => void): QuizPanel => {
  const panel = el("section", "quiz");
  let current: QuizPanelView = {
    room: null,
    quiz: { kind: "idle" },
    notice: null,
    quizzes: [],
    askedIds: [],
    hasTippers: false,
    shortcutRegistered: null,
  };
  let editing: { id: string | null } | null = null;
  let bulkOpen = false;
  let starting = false;
  let saving = false;
  let dragId: string | undefined;
  /** キーボードで動かした行の ID。作り直した一覧で、この行の取っ手にフォーカスを戻す。 */
  let focusGripId: string | undefined;
  let startButtons: HTMLButtonElement[] = [];
  let rendered:
    | { quizzes: unknown; askedIds: readonly string[]; open: boolean; opening: boolean }
    | undefined;
  let openId: string | undefined;
  /** 「次の番」の代わりに、操作する人が選んだ行。この窓の中だけで持つ。 */
  let selectedId: string | undefined;

  // 編集欄は 1 つの要素を使い回す。コメントが届いて一覧を作り直しても、入力が消えないように。
  const question = textInput(t.questionField, QUIZ_QUESTION_MAX_CHARS, t.questionField);
  // 4 行ぶんを持ち続け、選択肢の数 (`choiceCount`) を超える行は隠す。行を作り直さないので、入力は保たれる。
  let choiceCount: number = QUIZ_MAX_CHOICES;
  const choiceRows = QUIZ_CHOICES.map((letter, index) => {
    const input = textInput(t.choiceField(letter), QUIZ_CHOICE_MAX_CHARS, t.choiceField(letter));
    const radio = el("input");
    radio.type = "radio";
    radio.name = "quiz-correct";
    radio.value = letter;
    radio.setAttribute("aria-label", t.choiceIsCorrect(letter));
    const remove = iconButton("×", t.removeChoice(letter), () => dropChoice(index), "quiz-icon");
    const row = el("label", "quiz-choice");
    row.append(radio, el("span", "quiz-letter", letter), input, remove);
    return { row, input, radio, remove };
  });
  const choices = el("div", "quiz-choices");
  choices.append(...choiceRows.map(({ row }) => row));
  const addChoice = button(t.addChoice, () => setChoiceCount(choiceCount + 1), "quiz-add-choice");

  function setChoiceCount(count: number): void {
    choiceCount = count;
    choiceRows.forEach(({ row, input, radio, remove }, index) => {
      const shown = index < count;
      row.hidden = !shown;
      // 隠した行の入力と正解は持ち越さない。足し直したときに、前の文字が現れないように。
      if (!shown) {
        input.value = "";
        radio.checked = false;
      }
      remove.disabled = count <= QUIZ_MIN_CHOICES;
    });
    addChoice.disabled = count >= QUIZ_MAX_CHOICES;
  }

  function dropChoice(at: number): void {
    const visible = choiceRows.slice(0, choiceCount);
    const correct = visible.findIndex(({ radio }) => radio.checked);
    const next = removeChoice(
      { choices: visible.map(({ input }) => input.value), correct: correct < 0 ? null : correct },
      at,
    );
    next.choices.forEach((value, index) => {
      const row = choiceRows[index];
      if (row) {
        row.input.value = value;
        row.radio.checked = index === next.correct;
      }
    });
    setChoiceCount(next.choices.length);
  }
  const secondsField = secondsInput(t.secondsField);
  const secondsRow = el("label", "quiz-seconds");
  secondsRow.append(el("span", undefined, t.secondsField), secondsField);
  const editorError = el("p", "quiz-error");
  const save = button(
    t.save,
    () => {
      const parsed = parseQuizInput(
        {
          question: question.value,
          choices: choiceRows.slice(0, choiceCount).map(({ input }) => input.value),
          correct: choiceRows.find(({ radio }) => radio.checked)?.radio.value,
          seconds: secondsField.valueAsNumber,
        },
        t.quizInput,
      );
      if (!parsed.ok) {
        editorError.textContent = parsed.message;
        return;
      }
      editorError.textContent = "";
      saving = true;
      save.disabled = true;
      const id = editing?.id;
      void api
        .save(id ? { ...parsed.input, id } : parsed.input)
        .then((result) => {
          if (result.ok) closeEditor();
          else editorError.textContent = result.message;
        })
        .catch(onFailure)
        .finally(() => {
          saving = false;
          save.disabled = current.quiz.kind === "opening";
        });
    },
    "quiz-save",
  );
  const remove = button(
    t.remove,
    () => {
      const id = editing?.id;
      if (!id) return;
      void api.remove(id).then(closeEditor).catch(onFailure);
    },
    "danger",
  );
  const cancel = button(t.cancel, () => closeEditor());
  const editorActions = el("div", "quiz-editor-actions");
  editorActions.append(remove, cancel, save);
  const editor = el("div", "quiz-editor");
  editor.setAttribute("role", "group");
  editor.setAttribute("aria-label", t.editQuestion);
  editor.append(question, choices, addChoice, secondsRow, editorError, editorActions);

  const openEditor = (id: string | null): void => {
    const quiz = id === null ? undefined : current.quizzes.find((item) => item.id === id);
    editing = { id: quiz?.id ?? null };
    question.value = quiz?.question ?? "";
    setChoiceCount(quiz?.choices.length ?? QUIZ_MAX_CHOICES);
    choiceRows.forEach(({ input, radio }, index) => {
      input.value = quiz?.choices[index] ?? "";
      radio.checked = quiz?.correct === radio.value;
    });
    secondsField.value = String(quiz?.seconds ?? QUIZ_SECONDS_DEFAULT);
    editorError.textContent = "";
    remove.hidden = quiz === undefined;
    renderBody();
    question.focus();
  };

  function closeEditor(): void {
    editing = null;
    renderBody();
  }

  const closeNow = button(t.closeNow, () => void api.closeNow().catch(onFailure));
  const startError = el("p", "quiz-error");
  const notice = el("p", "quiz-error");
  notice.setAttribute("role", "status");
  const hint = el("p", "note");
  const shortcutHint = el("p", "note");

  const startPrepared = (id: string): void => {
    startError.textContent = "";
    starting = true;
    applyControls();
    void api
      .start(id)
      .then((result) => {
        if (!result.ok) startError.textContent = result.message ?? "";
      })
      .catch(onFailure)
      .finally(() => {
        starting = false;
        applyControls();
      });
  };

  const startButton = (id: string, label: string, className?: string): HTMLButtonElement => {
    const node = button(label, () => startPrepared(id), className);
    startButtons.push(node);
    return node;
  };

  // 出題中の表示 (残り時間・回答数・Close now)。作り直しても要素は同じものを使い、ticker がこれを書き換える。
  const timeFill = el("div", "quiz-time-fill");
  const timeBar = el("div", "quiz-time");
  timeBar.setAttribute("role", "progressbar");
  timeBar.setAttribute("aria-label", t.timeLeftLabel);
  timeBar.setAttribute("aria-valuemin", "0");
  timeBar.append(timeFill);
  const timeLeft = el("span", "quiz-time-left");
  const answered = el("span", "quiz-answered-count");
  const answeredLabel = el("span", "quiz-answered");
  answeredLabel.append(t.answeredAround[0], answered, t.answeredAround[1]);
  const live = el("div", "quiz-live");
  const liveTime = el("div", "quiz-live-row");
  liveTime.append(timeBar, timeLeft);
  const liveAnswers = el("div", "quiz-live-row");
  liveAnswers.append(answeredLabel, closeNow);
  live.append(liveTime, liveAnswers);

  const list = el("ol", "quiz-list");
  const summary = el("p", "note");

  function focusGrip(): void {
    if (focusGripId === undefined) return;
    list.querySelector<HTMLElement>(`[data-id="${CSS.escape(focusGripId)}"] .quiz-grip`)?.focus();
  }

  const moveTo = (id: string, toIndex: number): void => {
    void api
      .move(id, toIndex)
      .catch(onFailure)
      .finally(() => {
        // 一覧の更新は返事より先に届く。念のため、返事のあとにも戻す。
        focusGrip();
        focusGripId = undefined;
      });
  };

  const clearDropMarks = (): void => {
    for (const mark of list.querySelectorAll(".drop-before, .drop-after")) {
      mark.classList.remove("drop-before", "drop-after");
    }
  };

  const cardHeader = (grip: HTMLElement, label: HTMLElement, edit: HTMLElement): HTMLElement => {
    const header = el("div", "quiz-card-header");
    header.append(grip, label, el("span", "quiz-card-spacer"), edit);
    return header;
  };

  const row = (quiz: PreparedQuiz, index: number, expanded: boolean): HTMLElement => {
    const number = index + 1;
    const asked = current.askedIds.includes(quiz.id);
    const item = el("li", "quiz-row");
    item.dataset.id = quiz.id;

    const grip = iconButton("⠿", t.reorderQuestion(number), () => {}, "quiz-icon quiz-grip");
    grip.draggable = true;
    grip.title = t.gripTitle;
    grip.addEventListener("dragstart", (event) => {
      dragId = quiz.id;
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(DRAG_TYPE, quiz.id);
        event.dataTransfer.setDragImage(item, 0, 0);
      }
      item.classList.add("dragging");
    });
    grip.addEventListener("dragend", () => {
      dragId = undefined;
      item.classList.remove("dragging");
      clearDropMarks();
    });
    grip.addEventListener("keydown", (event) => {
      if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
      event.preventDefault();
      const from = current.quizzes.findIndex((other) => other.id === quiz.id);
      const target = from + (event.key === "ArrowUp" ? -1 : 1);
      if (from < 0 || target < 0 || target >= current.quizzes.length) return;
      focusGripId = quiz.id;
      moveTo(quiz.id, target);
    });

    const inLowerHalf = (event: DragEvent): boolean => {
      const box = item.getBoundingClientRect();
      return event.clientY > box.top + box.height / 2;
    };
    const fromGrip = (event: DragEvent): boolean =>
      dragId !== undefined && event.dataTransfer?.types.includes(DRAG_TYPE) === true;
    item.addEventListener("dragover", (event) => {
      if (!fromGrip(event)) return;
      event.preventDefault();
      clearDropMarks();
      item.classList.add(inLowerHalf(event) ? "drop-after" : "drop-before");
    });
    item.addEventListener("drop", (event) => {
      if (!fromGrip(event) || dragId === undefined) return;
      event.preventDefault();
      const dropped = dragId;
      const to = dropIndex(current.quizzes, dropped, quiz.id, inLowerHalf(event));
      dragId = undefined;
      clearDropMarks();
      if (to !== null) moveTo(dropped, to);
    });

    const edit = iconButton(
      "✎",
      t.editQuestionNumber(number),
      () => openEditor(quiz.id),
      "quiz-icon quiz-edit",
    );
    edit.disabled = editing !== null || bulkOpen || current.quiz.kind === "opening";

    if (!expanded) {
      const mark = el("span", "quiz-num", String(number));
      if (asked) mark.append(el("span", "quiz-check", "✓"));
      mark.setAttribute("aria-label", asked ? t.questionAsked(number) : t.questionNumber(number));
      const show = button(
        "",
        () => {
          selectedId = quiz.id;
          renderBody();
        },
        "quiz-show",
      );
      show.append(el("span", "quiz-text", quiz.question));
      show.setAttribute("aria-label", t.showQuestionNumber(number));
      show.title = quiz.question;
      show.disabled = current.quiz.kind === "open";
      item.append(grip, mark, show, edit);
      return item;
    }

    item.className = "quiz-card";
    const label = el("span", "quiz-card-label", t.questionNumber(number));
    if (asked) {
      const check = el("span", "quiz-check", "✓");
      check.setAttribute("role", "img");
      check.setAttribute("aria-label", t.asked);
      label.append(check);
    }
    const chips = el("ul", "quiz-chips");
    quizChoicesFor(quiz.choices.length).forEach((letter, i) => {
      const chip = el("li", "quiz-chip");
      chip.append(
        el("span", "quiz-chip-letter", letter),
        el("span", undefined, quiz.choices[i] ?? ""),
      );
      chips.append(chip);
    });
    item.append(
      cardHeader(grip, label, edit),
      el("p", "quiz-question", quiz.question),
      chips,
      current.quiz.kind === "open"
        ? live
        : startButton(quiz.id, t.startQuestionNumber(number), "primary quiz-start"),
    );
    return item;
  };

  const editorRow = (): HTMLElement => {
    const item = el("li", "quiz-row quiz-row-editing");
    item.append(editor);
    return item;
  };

  const add = button(t.addQuestion, () => openEditor(null), "quiz-add");
  const addInBulk = button(t.addInBulk, () => openBulk(), "quiz-add");
  const addRow = el("div", "quiz-add-row");
  addRow.append(add, addInBulk);

  const allSeconds = secondsInput(t.secondsForAll);
  const applySeconds = button(t.applySeconds, () => {
    allSecondsError.textContent = "";
    applySeconds.disabled = true;
    void api
      .setAllSeconds(allSeconds.valueAsNumber)
      .then((result) => {
        if (!result.ok) allSecondsError.textContent = result.message;
      })
      .catch(onFailure)
      .finally(() => {
        applySeconds.disabled = current.quizzes.length === 0 || editing !== null || bulkOpen;
      });
  });
  const allSecondsError = el("p", "quiz-error");
  allSeconds.addEventListener("input", () => {
    allSecondsError.textContent = "";
  });
  const allSecondsRow = el("div", "quiz-seconds");
  allSecondsRow.append(el("span", undefined, t.secondsForAll), allSeconds, applySeconds);

  // まとめて追加の欄。編集欄と同じく 1 つの要素を使い回し、一覧が作り直されても貼った文字が消えないようにする。
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  const copyPrompt = button(
    t.copyPrompt,
    () => {
      bulkError.textContent = "";
      void navigator.clipboard
        .writeText(quizPrompt(locale))
        .then(() => {
          copyPrompt.textContent = t.promptCopied;
          clearTimeout(copiedTimer);
          copiedTimer = setTimeout(() => {
            copyPrompt.textContent = t.copyPrompt;
          }, COPIED_FEEDBACK_MS);
        })
        .catch((error: unknown) => {
          console.error(error);
          bulkError.textContent = t.promptCopyFailed;
        });
    },
    "quiz-copy-prompt",
  );
  const pasted = el("textarea", "quiz-paste");
  pasted.rows = 8;
  pasted.spellcheck = false;
  pasted.placeholder = t.pasteQuizzes;
  pasted.setAttribute("aria-label", t.pasteQuizzes);
  const bulkError = el("p", "quiz-error");
  const importButton = button(
    t.importQuizzes,
    () => {
      bulkError.textContent = "";
      // 取り込みの結果が返る前に閉じたり開き直したりすると、成功で閉じる処理が、後から貼った文字を消してしまう。
      importButton.disabled = true;
      cancelBulk.disabled = true;
      void api
        .importQuizzes(pasted.value)
        .then((result) => {
          if (result.ok) closeBulk();
          else bulkError.textContent = result.message;
        })
        .catch(onFailure)
        .finally(() => {
          importButton.disabled = false;
          cancelBulk.disabled = false;
        });
    },
    "quiz-save",
  );
  const cancelBulk = button(t.cancel, () => closeBulk());
  const bulkActions = el("div", "quiz-editor-actions");
  bulkActions.append(cancelBulk, importButton);
  const bulkEditor = el("div", "quiz-editor");
  bulkEditor.hidden = true;
  bulkEditor.setAttribute("role", "group");
  bulkEditor.setAttribute("aria-label", t.bulkEditor);
  bulkEditor.append(copyPrompt, pasted, bulkError, bulkActions);

  function openBulk(): void {
    bulkOpen = true;
    bulkEditor.hidden = false;
    bulkError.textContent = "";
    renderBody();
    pasted.focus();
  }

  function closeBulk(): void {
    bulkOpen = false;
    bulkEditor.hidden = true;
    pasted.value = "";
    bulkError.textContent = "";
    renderBody();
  }
  const reorderHint = el("p", "note quiz-reorder-hint", t.reorderHint);
  const showFinal = button(t.showFinal, () => void api.showFinalResults().catch(onFailure));
  const showTippers = button(t.showTippers, () => void api.showSuperchatRanking().catch(onFailure));
  const hide = button(t.hide, () => void api.hide().catch(onFailure));
  const actions = el("div", "actions quiz-actions");
  actions.append(showFinal, showTippers, hide);

  panel.append(
    el("h2", undefined, t.quizTitle),
    startError,
    list,
    summary,
    bulkEditor,
    addRow,
    allSecondsRow,
    allSecondsError,
    reorderHint,
    notice,
    hint,
    actions,
    shortcutHint,
  );

  /** 状態欄と一覧の行を作り直す。編集欄の入力は保つ (作り直しで外れるフォーカスと選択も戻す)。 */
  function renderBody(): void {
    const { quizzes, askedIds, quiz } = current;
    // 出したあと、または選んだ行が一覧から消えたら、選びを捨てて「次の番」に戻す。
    if (
      (rendered !== undefined && rendered.askedIds !== askedIds) ||
      !quizzes.some((item) => item.id === selectedId)
    ) {
      selectedId = undefined;
    }
    openId =
      quiz.kind === "open"
        ? trackOpenId(openId, rendered?.askedIds ?? [], askedIds, quizzes)
        : undefined;
    rendered = { quizzes, askedIds, open: quiz.kind === "open", opening: quiz.kind === "opening" };
    // 作り直しで取っ手が外れると dragend が届かないので、ここで終わらせる。
    dragId = undefined;
    clearDropMarks();
    if (editing?.id && !quizzes.some((item) => item.id === editing?.id)) editing = null;
    const active = document.activeElement;
    const keep =
      active instanceof HTMLInputElement && editor.contains(active)
        ? { input: active, from: active.selectionStart, to: active.selectionEnd }
        : null;

    startButtons = [];
    const open = quiz.kind === "open";
    const turn = turnQuiz(quizzes, askedIds);
    const expandedId = open ? openId : (selectedId ?? turn?.id);
    const rows = quizzes.map((item, index) =>
      editing?.id === item.id ? editorRow() : row(item, index, item.id === expandedId),
    );
    if (editing?.id === null) rows.push(editorRow());
    // 出題中の問題が一覧から消えていても、編集中で行が編集欄に替わっていても、状況と「Close now」の置き場は残す。
    if (open && (editing?.id === openId || !quizzes.some((item) => item.id === openId))) {
      const orphan = el("li", "quiz-card");
      orphan.append(live);
      rows.unshift(orphan);
    }
    list.replaceChildren(...rows);
    list.hidden = rows.length === 0;
    summary.textContent =
      quizzes.length === 0
        ? t.noQuestions
        : !open && expandedId === undefined
          ? turnEndKind(quizzes, askedIds) === "all-asked"
            ? t.allAsked
            : t.endOfList
          : "";
    add.disabled = editing !== null || bulkOpen;
    addInBulk.disabled = editing !== null || bulkOpen;
    applySeconds.disabled = quizzes.length === 0 || editing !== null || bulkOpen;
    reorderHint.hidden = quizzes.length < 2;

    if (keep) {
      keep.input.focus();
      if (keep.from !== null && keep.to !== null) keep.input.setSelectionRange(keep.from, keep.to);
    }
    focusGrip();
    applyControls();
  }

  let ticker: ReturnType<typeof setInterval> | undefined;

  const renderProgress = (): void => {
    const { quiz } = current;
    if (quiz.kind !== "open") return;
    const remaining = Math.max(0, quiz.closesAt - Date.now());
    const seconds = countdownSeconds(quiz.closesAt, Date.now());
    timeFill.style.width = `${Math.min(1, remaining / quiz.durationMs) * 100}%`;
    timeBar.setAttribute("aria-valuemax", String(quiz.durationMs / 1000));
    timeBar.setAttribute("aria-valuenow", String(seconds));
    timeLeft.textContent = t.timeLeft(seconds);
    answered.textContent = String(quiz.answerCount);
  };

  function applyControls(): void {
    const controls = quizControls(current.room, current.quiz, current.hasTippers);
    for (const node of startButtons) node.disabled = !controls.canStart || starting;
    // 出題を送っているあいだは、問題の保存と削除も止める (どの問題を送っているかは main が持ち、ほかの問題は main が通す)。
    const opening = current.quiz.kind === "opening";
    save.disabled = opening || saving;
    remove.disabled = opening;
    closeNow.disabled = !controls.canClose;
    showFinal.disabled = !controls.canShowFinal;
    showTippers.disabled = !controls.canShowTippers;
    hide.disabled = !controls.canHide;
    hint.textContent = controls.hint === null ? "" : t.disconnectedHint;
    hint.hidden = controls.hint === null;
    shortcutHint.textContent =
      current.shortcutRegistered === null
        ? ""
        : current.shortcutRegistered
          ? t.shortcutHint(QUIZ_ADVANCE_KEYS)
          : t.shortcutFailed(QUIZ_ADVANCE_KEYS);
    shortcutHint.hidden = current.shortcutRegistered === null;
  }

  function render(): void {
    notice.textContent = current.notice ?? "";
    const open = current.quiz.kind === "open";
    // ショートカットなど、この欄のボタンを通らずに出題できたときも、前に断られた理由を残さない。
    if (open) startError.textContent = "";
    if (
      rendered === undefined ||
      rendered.quizzes !== current.quizzes ||
      rendered.askedIds !== current.askedIds ||
      rendered.open !== open ||
      rendered.opening !== (current.quiz.kind === "opening")
    ) {
      renderBody();
    } else {
      applyControls();
    }
    renderProgress();
    if (open && ticker === undefined) {
      ticker = setInterval(renderProgress, COUNTDOWN_TICK_MS);
    } else if (!open && ticker !== undefined) {
      clearInterval(ticker);
      ticker = undefined;
    }
  }

  render();
  return {
    element: panel,
    update: (view) => {
      current = view;
      render();
    },
  };
};
