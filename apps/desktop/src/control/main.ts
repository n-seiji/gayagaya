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
  "このルームを終了しますか？\nサーバーに残っているコピーは期限で消えます。この Mac に保存したコメントは残ります。";

const actions: RoomActions = {
  create: () => run(() => window.gayagaya.createRoom(), "ルームを作れませんでした"),
  end: () => {
    if (window.confirm(CONFIRM_END_ROOM)) {
      run(() => window.gayagaya.endRoom(), "ルームを終了できませんでした");
    }
  },
  copy: () => run(() => window.gayagaya.copyJoinUrl(), "コピーできませんでした"),
  exportJson: () =>
    run(async () => {
      const result = await window.gayagaya.exportComments();
      if (result.status === "saved") message.textContent = `書き出しました: ${result.path}`;
    }, "書き出せませんでした"),
};

const overlayCheckbox = el("input");
overlayCheckbox.type = "checkbox";
overlayCheckbox.checked = true;
const overlayLabel = el("label", "overlay-toggle", "オーバーレイを表示");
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
      showError("オーバーレイを切り替えられませんでした")(error);
    });
});

const lists = createLists((id) =>
  window.gayagaya.deleteComment(id).catch(showError("削除できませんでした")),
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

void window.gayagaya.ready().catch(showError("状態を読み込めませんでした"));

void window.gayagaya.getOverlayVisible().then((visible) => {
  overlayCheckbox.checked = visible;
});

render();
