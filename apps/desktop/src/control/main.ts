import { applyControlEvent, initialControlState, userTotals, type ControlState } from "./state";
import { el } from "./dom";
import { createLists } from "./lists";
import { renderRoomPanel, type RoomActions } from "./roomPanel";
import "./style.css";

// 操作窓の renderer。表示だけを持ち、鍵にもサーバーへの通信にも触れない (設計書 8.1)。
// 投稿された文字列は必ず textContent で描く。

let state: ControlState = initialControlState;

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
  create: () => run(() => window.gayagaya.createRoom(), "Couldn't create the room"),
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

const lists = createLists((id) =>
  window.gayagaya.deleteComment(id).catch(showError("Couldn't delete the comment")),
);

app.append(el("h1", undefined, "gayagaya"), roomSlot, message, overlayLabel, lists.element);

const render = (): void => {
  roomSlot.replaceChildren(renderRoomPanel(state.room, actions));
  lists.render(state.comments, userTotals(state.comments));
};

window.gayagaya.onControlEvent((event) => {
  state = applyControlEvent(state, event);
  render();
});

void window.gayagaya.ready().catch(showError("Couldn't load the state"));

void window.gayagaya.getOverlayVisible().then((visible) => {
  overlayCheckbox.checked = visible;
});

render();
