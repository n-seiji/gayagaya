import { NICKNAME_MAX_CHARS, type MeResponse } from "@gayagaya/shared";
import { join } from "./api";
import { appendAll, element } from "./dom";
import { loadNickname, saveNickname } from "./settings";
import { TAGLINE } from "./texts";
import { wordmark } from "./wordmark";

const NICKNAME_LABEL = "ニックネーム";
const JOIN_LABEL = "参加する";

/** 参加前の画面。ニックネームを入れて参加する。入れたニックネームは次回のために覚えておく。 */
export const renderJoin = (
  root: HTMLElement,
  roomId: string,
  onJoined: (me: MeResponse) => void,
): void => {
  const container = element("main", "app entry");
  const form = element("form", "entry-form");
  const label = element("label", "entry-label", NICKNAME_LABEL);
  const input = element("input", "entry-input");
  input.type = "text";
  input.maxLength = NICKNAME_MAX_CHARS;
  input.setAttribute("autocomplete", "nickname");
  input.value = loadNickname();
  label.appendChild(input);
  const button = element("button", "primary-button", JOIN_LABEL);
  button.type = "submit";
  const error = element("p", "error");
  error.setAttribute("role", "alert");

  let busy = false;
  const refresh = (): void => {
    button.disabled = busy || input.value.trim().length === 0;
  };
  refresh();
  input.addEventListener("input", refresh);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (button.disabled) return;
    void (async (): Promise<void> => {
      busy = true;
      refresh();
      error.textContent = "";
      const result = await join(roomId, input.value);
      busy = false;
      refresh();
      if (!result.ok) {
        error.textContent = result.error;
        return;
      }
      saveNickname(result.data.user.name);
      onJoined(result.data);
    })();
  });

  appendAll(form, label, button, error);
  appendAll(container, wordmark("wordmark-large"), element("p", "tagline", TAGLINE), form);
  root.replaceChildren(container);
  input.focus();
};
