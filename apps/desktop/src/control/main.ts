import { TRAIL_MARK } from "@gayagaya/shared";
import { createRoomOptions, initialCreateForm, type CreateForm } from "./createForm";
import { applyControlEvent, initialControlState, userTotals, type ControlState } from "./state";
import { el } from "./dom";
import { createLists } from "./lists";
import { createQuizPanel } from "./quizPanel";
import { renderRoomPanel, type RoomActions } from "./roomPanel";
import { trailSvg } from "./trail";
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

const overlayCheckbox = el("input");
overlayCheckbox.type = "checkbox";
overlayCheckbox.checked = true;
const overlayLabel = el("label", "overlay-toggle", "Show overlay");
overlayLabel.prepend(overlayCheckbox);
overlayCheckbox.addEventListener("change", () => {
  const visible = overlayCheckbox.checked;
  void window.gayagaya
    .setOverlayVisible(visible)
    .then((result) => {
      overlayCheckbox.checked = result;
    })
    .catch((error: unknown) => {
      overlayCheckbox.checked = !visible;
      showError("Couldn't switch the overlay")(error);
    });
});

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
brand.append(el("h1", undefined, "gayagaya"), trailSvg(TRAIL_MARK, "trail trail-mark"));
side.append(brand, roomSlot, quizPanel.element, message, overlayLabel);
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

void window.gayagaya.getOverlayVisible().then((visible) => {
  overlayCheckbox.checked = visible;
});

render();
