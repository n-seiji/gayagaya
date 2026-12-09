import { FLOW_SPEEDS, SUPERCHATS, isFlowSpeed, type SuperchatAmount } from "@nico-dou/shared";
import type { ConnectionStatus } from "../shared/types";
import { applyServerEvent, emptyControlState, type ControlState } from "./state";
import "./style.css";

// 操作窓の renderer。表示だけを持ち、トークンにもサーバーへの通信にも触れない (設計書 8.1)。
// 投稿された文字列は必ず textContent で描く。

let state: ControlState = emptyControlState;

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const app = document.getElementById("app") as HTMLDivElement;

// ---- 接続設定 ----
const settingsSection = el("section", "settings");
const serverUrlLabel = el("label", "field", "サーバーの URL");
const serverUrlInput = el("input") as HTMLInputElement;
serverUrlInput.type = "text";
serverUrlInput.placeholder = "http://localhost:5173";
serverUrlInput.autocomplete = "off";
serverUrlLabel.append(serverUrlInput);

const tokenLabel = el("label", "field", "ホストトークン");
const tokenInput = el("input") as HTMLInputElement;
tokenInput.type = "password";
tokenInput.placeholder = "サーバーの HOST_TOKEN と同じ値";
tokenInput.autocomplete = "off";
tokenLabel.append(tokenInput);

const saveButton = el("button", undefined, "保存して接続");
saveButton.type = "submit";
const settingsForm = el("form", "settings-form");
settingsForm.append(serverUrlLabel, tokenLabel, saveButton);
const statusText = el("p", "status", "切断");
const settingsMessage = el("p", "message");
const overlayCheckbox = el("input") as HTMLInputElement;
overlayCheckbox.type = "checkbox";
overlayCheckbox.checked = true;
const overlayLabel = el("label", "field overlay-toggle", "オーバーレイを表示");
overlayLabel.prepend(overlayCheckbox);
overlayCheckbox.addEventListener("change", () => {
  const visible = overlayCheckbox.checked;
  void window.nicoDou
    .setOverlayVisible(visible)
    .then((result) => {
      overlayCheckbox.checked = result;
    })
    .catch((error: unknown) => {
      overlayCheckbox.checked = !visible;
      settingsMessage.textContent = `オーバーレイの切り替えに失敗しました: ${String(error)}`;
    });
});

const speedLabel = el("label", "field", "コメントの速度");
const speedSelect = el("select") as HTMLSelectElement;
for (const [id, config] of Object.entries(FLOW_SPEEDS)) {
  const option = el("option", undefined, config.label);
  option.value = id;
  speedSelect.append(option);
}
speedLabel.append(speedSelect);
speedSelect.addEventListener("change", () => {
  const value = speedSelect.value;
  if (!isFlowSpeed(value)) return;
  void window.nicoDou.setFlowSpeed(value).catch((error: unknown) => {
    settingsMessage.textContent = `速度を保存できませんでした: ${String(error)}`;
  });
});

settingsSection.append(
  el("h1", undefined, "nico-dou"),
  settingsForm,
  statusText,
  settingsMessage,
  overlayLabel,
  speedLabel,
);

// ---- 一覧 ----
const commentsList = el("ul", "comments");
const commentsSection = el("section", "panel");
commentsSection.append(el("h2", undefined, "コメント"), commentsList);

const usersList = el("ul", "users");
const usersSection = el("section", "panel");
usersSection.append(el("h2", undefined, "ユーザー"), usersList);

const lists = el("main", "lists");
lists.append(commentsSection, usersSection);
app.append(settingsSection, lists);

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  connecting: "接続中…",
  connected: "接続済み",
  disconnected: "切断",
  "auth-error": "トークンが違います",
};

const superchatColor = (amount: SuperchatAmount | null): string | undefined =>
  SUPERCHATS.find((s) => s.amount === amount)?.color;

const formatMoney = (amount: number): string => `¥${amount.toLocaleString("ja-JP")}`;

const renderComments = (): void => {
  commentsList.replaceChildren(
    ...state.comments.map((comment) => {
      const row = el("li", "comment-row");

      const body = el("p", "comment-body", comment.body);

      const meta = el("p", "comment-meta");
      const who = el("span", undefined, `${comment.user.name} (${comment.user.email})`);
      const direction = el("span", undefined, comment.direction);
      const time = el(
        "span",
        undefined,
        new Date(comment.createdAt).toLocaleString("ja-JP", { hour12: false }),
      );
      meta.append(who, direction, time);
      if (comment.superchatAmount !== null) {
        const amount = el("span", "superchat", formatMoney(comment.superchatAmount));
        amount.style.color = superchatColor(comment.superchatAmount) ?? "";
        meta.append(amount);
      }

      const deleteButton = el("button", "delete-button", "削除");
      deleteButton.type = "button";
      deleteButton.addEventListener("click", () => {
        deleteButton.disabled = true;
        void window.nicoDou
          .deleteComment(comment.id)
          .catch((error: unknown) => {
            settingsMessage.textContent = `削除できませんでした: ${String(error)}`;
          })
          .finally(() => {
            deleteButton.disabled = false;
          });
      });

      row.append(body, meta, deleteButton);
      return row;
    }),
  );
};

const renderUsers = (): void => {
  usersList.replaceChildren(
    ...state.users.map((user) => {
      const row = el("li", "user-row");
      row.append(
        el("span", "user-name", user.name),
        el("span", "user-email", user.email),
        el("span", "user-total", formatMoney(user.superchatTotal)),
      );
      return row;
    }),
  );
};

const render = (): void => {
  renderComments();
  renderUsers();
};

settingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const token = tokenInput.value.trim();
  void window.nicoDou
    .saveConnectionSettings({
      serverUrl: serverUrlInput.value,
      ...(token ? { hostToken: token } : {}),
    })
    .then((view) => {
      serverUrlInput.value = view.serverUrl;
      tokenInput.value = "";
      tokenInput.placeholder = view.hasHostToken
        ? "保存済み（変更するときだけ入力）"
        : "サーバーの HOST_TOKEN と同じ値";
      settingsMessage.textContent = view.encryptionAvailable
        ? "保存しました"
        : "保存しました（ただし OS の暗号化が使えないため、トークンは保存されていません）";
    })
    .catch((error: unknown) => {
      settingsMessage.textContent = `保存できませんでした: ${String(error)}`;
    });
});

window.nicoDou.onConnectionStatus((status) => {
  statusText.textContent = STATUS_LABEL[status];
  statusText.dataset.status = status;
});

window.nicoDou.onServerEvent((event) => {
  state = applyServerEvent(state, event);
  render();
});

void window.nicoDou.getOverlayVisible().then((visible) => {
  overlayCheckbox.checked = visible;
});

void window.nicoDou.getFlowSpeed().then((speed) => {
  speedSelect.value = speed;
});

void window.nicoDou.getConnectionSettings().then((view) => {
  serverUrlInput.value = view.serverUrl;
  tokenInput.placeholder = view.hasHostToken
    ? "保存済み（変更するときだけ入力）"
    : "サーバーの HOST_TOKEN と同じ値";
  if (!view.encryptionAvailable)
    settingsMessage.textContent =
      "この環境では OS の暗号化が使えないため、トークンを保存できません";
});

render();
