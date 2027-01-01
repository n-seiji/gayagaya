import { canCreateRoom } from "../shared/canCreateRoom";
import type { RoomSession, RoomState } from "../shared/types";
import type { CreateForm } from "./createForm";
import { button, el, formatTime } from "./dom";
import { renderQr } from "./qr";
import { t } from "./texts";

export type RoomActions = Readonly<{
  create: () => void;
  /** 「ルームを作る」の前の入力。変えても再描画せず、入力の値だけを持つ側に渡す。 */
  editCreateForm: (form: CreateForm) => void;
  end: () => void;
  copy: () => void;
  exportJson: () => void;
}>;

/** Google ログインの選択肢。サーバーが使えるときだけ出す。ドメイン欄はチェックしたときだけ見せる。 */
const googleOptions = (form: CreateForm, actions: RoomActions, disabled: boolean): HTMLElement => {
  const checkbox = el("input");
  checkbox.type = "checkbox";
  checkbox.checked = form.requireGoogle;
  checkbox.disabled = disabled;
  const toggle = el("label", "create-option", t.requireGoogle);
  toggle.prepend(checkbox);

  const domains = el("input");
  domains.type = "text";
  domains.value = form.domainsText;
  domains.disabled = disabled;
  domains.placeholder = "example.com, example.org";
  const domainsField = el("label", "create-domains", t.allowedDomains);
  domainsField.hidden = !form.requireGoogle;
  domainsField.append(domains);

  const edit = (): void => {
    domainsField.hidden = !checkbox.checked;
    actions.editCreateForm({ requireGoogle: checkbox.checked, domainsText: domains.value });
  };
  checkbox.addEventListener("change", edit);
  domains.addEventListener("input", edit);
  const box = el("div", "create-google");
  box.append(toggle, domainsField);
  return box;
};

const createButton = (
  actions: RoomActions,
  form: CreateForm | null,
  disabled = false,
): HTMLElement => {
  const create = button(t.createRoom, actions.create, "primary");
  create.disabled = disabled;
  const box = el("div", "create");
  if (form) box.append(googleOptions(form, actions, disabled));
  box.append(create, el("p", "note", t.roomLifetimeNote));
  return box;
};

/** 記録を開けなかったルームには書き出す元が無いので、書き出しは押せない。ルームを終えるのは今までどおり押せる。 */
const roomActions = (actions: RoomActions, withEnd: boolean, exportable: boolean): HTMLElement => {
  const row = el("div", "actions");
  const exportButton = button(t.exportJson, actions.exportJson);
  exportButton.disabled = !exportable;
  row.append(exportButton);
  if (withEnd) row.append(button(t.endRoom, actions.end, "danger"));
  return row;
};

/** URL の末尾 (ルーム ID) だけを明るくする。読み上げて伝えるのはこの部分。 */
const joinUrlLine = (url: string): HTMLElement => {
  const line = el("p", "join-url");
  const idStart = url.lastIndexOf("/") + 1;
  line.append(
    el("span", "join-url-base", url.slice(0, idStart)),
    el("span", "join-url-id", url.slice(idStart)),
  );
  return line;
};

/** 参加用の URL・QR・期限。会場で映すのはこのカードなので、操作窓で一番目立たせる。 */
const joinCard = (room: RoomSession, actions: RoomActions): HTMLElement => {
  const card = el("div", "join-card");
  const qr = el("div", "qr");
  qr.append(renderQr(room.joinUrl));
  const meta = el("div", "join-meta");
  meta.append(button(t.copy, actions.copy), el("p", "note", t.until(formatTime(room.expiresAt))));
  card.append(qr, joinUrlLine(room.joinUrl), meta);
  if (room.access === "google") card.append(el("p", "note", t.googleRequiredNote));
  return card;
};

const isLiveKind = (
  state: RoomState,
): state is Extract<RoomState, { kind: keyof typeof t.status }> => state.kind in t.status;

/** 状態に応じたルーム欄を作る。状態が来るたびに作り直す。 */
export const renderRoomPanel = (
  state: RoomState | null,
  actions: RoomActions,
  createForm: CreateForm | null,
  exportable: boolean,
): HTMLElement => {
  const panel = el("section", "room");
  if (state === null || state.kind === "loading") return panel;
  if (isLiveKind(state)) {
    const status = el("p", "status", t.status[state.kind]);
    status.dataset.status = state.kind;
    panel.append(status, joinCard(state.room, actions), roomActions(actions, true, exportable));
    return panel;
  }
  switch (state.kind) {
    case "no-room":
      panel.append(createButton(actions, createForm));
      break;
    case "creating":
      panel.append(el("p", "status", t.creatingRoom), createButton(actions, createForm, true));
      break;
    case "ending":
      panel.append(el("p", "status", t.endingRoom));
      break;
    case "expired":
      panel.append(
        el("p", "status error", t.roomExpired),
        createButton(actions, createForm),
        roomActions(actions, true, exportable),
      );
      break;
    case "error": {
      const status = el("p", "status error", state.message);
      status.dataset.status = "error";
      panel.append(status);
      if (canCreateRoom(state)) panel.append(createButton(actions, createForm));
      if (state.room) panel.append(roomActions(actions, true, exportable));
      break;
    }
  }
  return panel;
};
