import { canCreateRoom } from "../shared/canCreateRoom";
import type { RoomSession, RoomState } from "../shared/types";
import type { CreateForm } from "./createForm";
import { button, el, formatTime } from "./dom";
import { renderQr } from "./qr";

export type RoomActions = Readonly<{
  create: () => void;
  /** 「ルームを作る」の前の入力。変えても再描画せず、入力の値だけを持つ側に渡す。 */
  editCreateForm: (form: CreateForm) => void;
  end: () => void;
  copy: () => void;
  exportJson: () => void;
}>;

const STATUS_LABEL = {
  connecting: "Connecting…",
  connected: "Connected",
  disconnected: "Disconnected (reconnecting…)",
} as const;

const ROOM_LIFETIME_NOTE = "Rooms last 24 hours. Comments are saved only on this Mac.";
const GOOGLE_REQUIRED_NOTE = "Google sign-in required";

/** Google ログインの選択肢。サーバーが使えるときだけ出す。ドメイン欄はチェックしたときだけ見せる。 */
const googleOptions = (form: CreateForm, actions: RoomActions, disabled: boolean): HTMLElement => {
  const checkbox = el("input");
  checkbox.type = "checkbox";
  checkbox.checked = form.requireGoogle;
  checkbox.disabled = disabled;
  const toggle = el("label", "create-option", "Require Google sign-in");
  toggle.prepend(checkbox);

  const domains = el("input");
  domains.type = "text";
  domains.value = form.domainsText;
  domains.disabled = disabled;
  domains.placeholder = "example.com, example.org";
  const domainsField = el(
    "label",
    "create-domains",
    "Allowed email domains (comma separated, optional)",
  );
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
  const create = button("Create room", actions.create, "primary");
  create.disabled = disabled;
  const box = el("div", "create");
  if (form) box.append(googleOptions(form, actions, disabled));
  box.append(create, el("p", "note", ROOM_LIFETIME_NOTE));
  return box;
};

const roomActions = (actions: RoomActions, withEnd: boolean): HTMLElement => {
  const row = el("div", "actions");
  row.append(button("Export (JSON)", actions.exportJson));
  if (withEnd) row.append(button("End room", actions.end, "danger"));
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
  meta.append(button("Copy", actions.copy), el("p", "note", `Until ${formatTime(room.expiresAt)}`));
  card.append(qr, joinUrlLine(room.joinUrl), meta);
  if (room.access === "google") card.append(el("p", "note", GOOGLE_REQUIRED_NOTE));
  return card;
};

const isLiveKind = (
  state: RoomState,
): state is Extract<RoomState, { kind: keyof typeof STATUS_LABEL }> => state.kind in STATUS_LABEL;

/** 状態に応じたルーム欄を作る。状態が来るたびに作り直す。 */
export const renderRoomPanel = (
  state: RoomState | null,
  actions: RoomActions,
  createForm: CreateForm | null,
): HTMLElement => {
  const panel = el("section", "room");
  if (state === null) return panel;
  if (isLiveKind(state)) {
    const status = el("p", "status", STATUS_LABEL[state.kind]);
    status.dataset.status = state.kind;
    panel.append(status, joinCard(state.room, actions), roomActions(actions, true));
    return panel;
  }
  switch (state.kind) {
    case "no-room":
      panel.append(createButton(actions, createForm));
      break;
    case "creating":
      panel.append(el("p", "status", "Creating room…"), createButton(actions, createForm, true));
      break;
    case "expired":
      panel.append(
        el("p", "status error", "This room has expired"),
        createButton(actions, createForm),
        roomActions(actions, true),
      );
      break;
    case "error": {
      const status = el("p", "status error", state.message);
      status.dataset.status = "error";
      panel.append(status);
      if (canCreateRoom(state)) panel.append(createButton(actions, createForm));
      if (state.room) panel.append(roomActions(actions, true));
      break;
    }
  }
  return panel;
};
