import type { Comment } from "@gayagaya/shared";
import { createRoomOptions, initialCreateForm, type CreateForm } from "./createForm";
import { applyControlEvent, initialControlState, type ControlState } from "./state";
import type { DisplayList } from "../shared/types";
import { userTotals, type UserTotal } from "../shared/userTotals";
import { el } from "./dom";
import { displayLabel } from "./displayLabel";
import { createLists } from "./lists";
import { createQuizPanel } from "./quizPanel";
import { renderRoomPanel, type RoomActions } from "./roomPanel";
import { locale, t } from "./texts";
import { wordmark } from "./wordmark";
import "./style.css";

// 操作窓の renderer。表示だけを持ち、鍵にもサーバーへの通信にも触れない (設計書 8.1)。
// 投稿された文字列は必ず textContent で描く。

let state: ControlState = initialControlState;
// 入力の値は、ルーム欄を作り直しても消えないよう DOM の外に持つ。
let createForm: CreateForm = initialCreateForm;
// Google ログインを選べるサーバーか。聞けるまでは null で、選択肢は出さない。
let googleSignIn: boolean | null = null;

document.documentElement.lang = locale;

const app = document.getElementById("app") as HTMLDivElement;
const message = el("p", "message");
const roomSlot = el("div", "room-slot");

const showError = (prefix: string) => (error: unknown) => {
  console.error(error);
  message.textContent = `${prefix}: ${error instanceof Error ? error.message : String(error)}`;
};

const run = (task: () => Promise<unknown>, failure: string): void => {
  message.textContent = "";
  void task().catch(showError(failure));
};

const actions: RoomActions = {
  create: () =>
    run(() => window.gayagaya.createRoom(createRoomOptions(createForm)), t.createFailed),
  editCreateForm: (form) => {
    createForm = form;
  },
  end: () => {
    if (window.confirm(t.confirmEndRoom)) {
      run(() => window.gayagaya.endRoom(), t.endFailed);
    }
  },
  copy: () => run(() => window.gayagaya.copyJoinUrl(), t.copyFailed),
  exportJson: () =>
    run(async () => {
      const result = await window.gayagaya.exportComments();
      if (result.status === "saved") message.textContent = t.exportedTo(result.path);
    }, t.exportFailed),
};

/** main が持つ ON / OFF を映すスイッチ。切り替えに失敗したら元に戻す。 */
const createSwitch = (
  text: string,
  read: () => Promise<boolean>,
  write: (value: boolean) => Promise<boolean>,
  failureMessage: string,
): HTMLLabelElement => {
  const checkbox = el("input");
  checkbox.type = "checkbox";
  checkbox.checked = true;
  const label = el("label", "toggle", text);
  label.prepend(checkbox);
  checkbox.addEventListener("change", () => {
    const wanted = checkbox.checked;
    void write(wanted)
      .then((result) => {
        checkbox.checked = result;
      })
      .catch((error: unknown) => {
        checkbox.checked = !wanted;
        showError(failureMessage)(error);
      });
  });
  void read().then((value) => {
    checkbox.checked = value;
  });
  return label;
};

/** main が持つ、オーバーレイを出すディスプレイの選択。一覧は抜き差しのたびに main から届く。 */
const createDisplayField = (): HTMLLabelElement => {
  const select = el("select", "display-select");
  const label = el("label", "display-field", t.overlayDisplay);
  label.append(select);
  const show = ({ displays, selectedId }: DisplayList): void => {
    select.replaceChildren(
      ...displays.map((display, index) => {
        const option = el("option", undefined, displayLabel(display, index, t));
        option.value = String(display.id);
        return option;
      }),
    );
    select.value = String(selectedId);
  };
  select.addEventListener("change", () => {
    void window.gayagaya
      .setOverlayDisplay(Number(select.value))
      .then(show)
      .catch((error: unknown) => {
        showError(t.displaySwitchFailed)(error);
        void window.gayagaya.getDisplays().then(show);
      });
  });
  window.gayagaya.onDisplaysChanged(show);
  void window.gayagaya.getDisplays().then(show).catch(showError(t.displaySwitchFailed));
  return label;
};

const switches = el("div", "switches");
switches.append(
  createDisplayField(),
  createSwitch(
    t.showOverlay,
    () => window.gayagaya.getOverlayVisible(),
    (visible) => window.gayagaya.setOverlayVisible(visible),
    t.overlaySwitchFailed,
  ),
  createSwitch(
    t.sound,
    () => window.gayagaya.getSoundEnabled(),
    (enabled) => window.gayagaya.setSoundEnabled(enabled),
    t.soundSwitchFailed,
  ),
);

const quizPanel = createQuizPanel(
  {
    save: (input) => window.gayagaya.saveQuiz(input),
    importQuizzes: (text) => window.gayagaya.importQuizzes(text),
    setAllSeconds: (seconds) => window.gayagaya.setAllQuizSeconds(seconds),
    remove: (id) => window.gayagaya.deleteQuiz(id),
    move: (id, toIndex) => window.gayagaya.moveQuiz(id, toIndex),
    start: (id) => window.gayagaya.startPreparedQuiz(id),
    closeNow: () => window.gayagaya.closeQuizNow(),
    showFinalResults: () => window.gayagaya.showFinalResults(),
    showSuperchatRanking: () => window.gayagaya.showSuperchatRanking(),
    hide: () => window.gayagaya.hideQuiz(),
  },
  showError(t.quizUpdateFailed),
);

const lists = createLists((id) =>
  window.gayagaya.deleteComment(id).catch(showError(t.commentDeleteFailed)),
);

// 左は参加の案内と操作、右はコメントと人。右だけが長くなるので、列を分けて右を中で流す。
const side = el("div", "side");
const brand = el("header", "brand");
const title = el("h1");
title.append(wordmark());
brand.append(title);
side.append(brand, roomSlot, quizPanel.element, message, switches);
app.append(side, lists.element);

// ルーム欄は、ルームの状態か、書き出せるかが変わったときだけ作り直す。コメントが届くたびに作り直すと、入力中の欄が消える。
let renderedRoom: ControlState["room"] | undefined;
let renderedExportable: boolean | undefined;

// コメントの一覧と合計は、コメントが入れ替わったときだけ計算し直す。クイズの答えのたびに全件を数え直さない。
let renderedComments: readonly Comment[] | undefined;
let totals: readonly UserTotal[] = [];

const render = (): void => {
  if (state.room !== renderedRoom || state.exportable !== renderedExportable) {
    renderedRoom = state.room;
    renderedExportable = state.exportable;
    roomSlot.replaceChildren(
      renderRoomPanel(state.room, actions, googleSignIn ? createForm : null, state.exportable),
    );
  }
  const commentsChanged = state.comments !== renderedComments;
  if (commentsChanged) {
    renderedComments = state.comments;
    totals = userTotals(state.comments);
  }
  quizPanel.update({
    room: state.room,
    quiz: state.quiz,
    notice: state.quizNotice,
    quizzes: state.quizzes,
    askedIds: state.askedIds,
    hasTippers: totals.some(({ total }) => total > 0),
    shortcutRegistered: state.shortcutRegistered,
  });
  if (commentsChanged) lists.render(state.comments, totals);
};

/** まだ聞けていないときだけ、サーバーに聞く。聞けたら、選択肢を出すためにルーム欄を作り直す。 */
const loadServerConfig = (): void => {
  if (googleSignIn !== null) return;
  void window.gayagaya
    .getServerConfig()
    .then((config) => {
      if (config === null) return;
      googleSignIn = config.googleSignIn;
      renderedRoom = undefined;
      render();
    })
    .catch(showError(t.serverSettingsFailed));
};

window.gayagaya.onControlEvent((event) => {
  state = applyControlEvent(state, event);
  if (event.type === "state") loadServerConfig();
  render();
});

void window.gayagaya.ready().catch(showError(t.stateLoadFailed));

render();
