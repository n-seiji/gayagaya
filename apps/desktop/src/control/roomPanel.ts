import type { RoomErrorReason, RoomSession, RoomState } from "../shared/types";
import { button, el, formatTime } from "./dom";
import { renderQr } from "./qr";

export type RoomActions = Readonly<{
  create: () => void;
  end: () => void;
  copy: () => void;
  exportJson: () => void;
}>;

const STATUS_LABEL = {
  connecting: "接続中…",
  connected: "接続済み",
  disconnected: "切断中 (つなぎ直しています)",
} as const;

const ROOM_LIFETIME_NOTE =
  "ルームは作ってから 24 時間で終わります。コメントはこの Mac にだけ保存されます。";

const createButton = (actions: RoomActions, disabled = false): HTMLElement => {
  const create = button("ルームを作る", actions.create, "primary");
  create.disabled = disabled;
  const box = el("div", "create");
  box.append(create, el("p", "note", ROOM_LIFETIME_NOTE));
  return box;
};

const roomActions = (actions: RoomActions, withEnd: boolean): HTMLElement => {
  const row = el("div", "actions");
  row.append(button("書き出す (JSON)", actions.exportJson));
  if (withEnd) row.append(button("ルームを終了", actions.end));
  return row;
};

/** 参加用の URL・QR・期限。参加者に見せる情報はここに集める。 */
const joinCard = (room: RoomSession, actions: RoomActions): HTMLElement => {
  const card = el("div", "join-card");
  const info = el("div", "join-info");
  const copy = el("div", "join-url-row");
  copy.append(el("p", "join-url", room.joinUrl), button("コピー", actions.copy));
  info.append(copy, el("p", "note", `${formatTime(room.expiresAt)} まで`));
  const qr = el("div", "qr");
  qr.append(renderQr(room.joinUrl));
  card.append(qr, info);
  return card;
};

const isLiveKind = (
  state: RoomState,
): state is Extract<RoomState, { kind: keyof typeof STATUS_LABEL }> => state.kind in STATUS_LABEL;

const canCreateAfter = (reason: RoomErrorReason): boolean => reason !== "config";

/** 状態に応じたルーム欄を作る。状態が来るたびに作り直す。 */
export const renderRoomPanel = (state: RoomState | null, actions: RoomActions): HTMLElement => {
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
      panel.append(createButton(actions));
      break;
    case "creating":
      panel.append(el("p", "status", "ルームを作っています…"), createButton(actions, true));
      break;
    case "expired":
      panel.append(
        el("p", "status error", "ルームの期限が切れました"),
        createButton(actions),
        roomActions(actions, true),
      );
      break;
    case "error": {
      const status = el("p", "status error", state.message);
      status.dataset.status = "error";
      panel.append(status);
      if (canCreateAfter(state.reason)) panel.append(createButton(actions));
      if (state.room) panel.append(roomActions(actions, true));
      break;
    }
  }
  return panel;
};
