import { createRoomOptions, initialCreateForm, type CreateForm } from "./createForm";
import { applyControlEvent, initialControlState, userTotals, type ControlState } from "./state";
import { el } from "./dom";
import { createLists } from "./lists";
import { createQuizPanel } from "./quizPanel";
import { renderRoomPanel, type RoomActions } from "./roomPanel";
import { wordmark } from "./wordmark";
import "./style.css";

// 操作窓の renderer。表示だけを持ち、鍵にもサーバーへの通信にも触れない (設計書 8.1)。
// 投稿された文字列は必ず textContent で描く。

let state: ControlState = initialControlState;
// 入力の値は、ルーム欄を作り直しても消えないよう DOM の外に持つ。
let createForm: CreateForm = initialCreateForm;
// Google ログインを選べるサーバーか。聞けるまでは null で、選択肢は出さない。
let googleSignIn: boolean | null = null;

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

const CONFIRM_END_ROOM =
  "End this room?\nThe copy on the server disappears when the room expires. Comments saved on this Mac stay.";

const actions: RoomActions = {
  create: () =>
    run(
      () => window.gayagaya.createRoom(createRoomOptions(createForm)),
      "Couldn't create the room",
    ),
  editCreateForm: (form) => {
    createForm = form;
  },
  end: () => {
    if (window.confirm(CONFIRM_END_ROOM)) {
      run(() => window.gayagaya.endRoom(), "Couldn't end the room");
    }
  },
  copy: () => run(() => window.gayagaya.copyJoinUrl(), "Couldn't copy the link"),
  exportJson: () =>
    run(async () => {
      const result = await window.gayagaya.exportComments();
      if (result.status === "saved") message.textContent = `Exported to ${result.path}`;
    }, "Couldn't export"),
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

const switches = el("div", "switches");
switches.append(
  createSwitch(
    "Show overlay",
    () => window.gayagaya.getOverlayVisible(),
    (visible) => window.gayagaya.setOverlayVisible(visible),
    "Couldn't switch the overlay",
  ),
  createSwitch(
    "Sound",
    () => window.gayagaya.getSoundEnabled(),
    (enabled) => window.gayagaya.setSoundEnabled(enabled),
    "Couldn't switch the sound",
  ),
  createSwitch(
    "See-through comments",
    () => window.gayagaya.getCommentSeeThrough(),
    (enabled) => window.gayagaya.setCommentSeeThrough(enabled),
    "Couldn't switch the comment opacity",
  ),
);

const quizPanel = createQuizPanel(
  {
    start: (input) => window.gayagaya.startQuiz(input),
    closeNow: () => window.gayagaya.closeQuizNow(),
    showFinalResults: () => window.gayagaya.showFinalResults(),
    hide: () => window.gayagaya.hideQuiz(),
  },
  showError("Couldn't update the quiz"),
);

const lists = createLists((id) =>
  window.gayagaya.deleteComment(id).catch(showError("Couldn't delete the comment")),
);

// 左は参加の案内と操作、右はコメントと人。右だけが長くなるので、列を分けて右を中で流す。
const side = el("div", "side");
const brand = el("header", "brand");
const title = el("h1");
title.append(wordmark());
brand.append(title);
side.append(brand, roomSlot, quizPanel.element, message, switches);
app.append(side, lists.element);

// ルーム欄は、ルームの状態が変わったときだけ作り直す。コメントが届くたびに作り直すと、入力中の欄が消える。
let renderedRoom: ControlState["room"] | undefined;

const render = (): void => {
  if (state.room !== renderedRoom) {
    renderedRoom = state.room;
    roomSlot.replaceChildren(
      renderRoomPanel(state.room, actions, googleSignIn ? createForm : null),
    );
  }
  quizPanel.update(state.room, state.quiz, state.quizNotice);
  lists.render(state.comments, userTotals(state.comments));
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
    .catch(showError("Couldn't read the server settings"));
};

window.gayagaya.onControlEvent((event) => {
  state = applyControlEvent(state, event);
  if (event.type === "state") loadServerConfig();
  render();
});

void window.gayagaya.ready().catch(showError("Couldn't load the state"));

render();
