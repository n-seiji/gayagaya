import { element } from "./dom";
import { entryScreen } from "./entry";

/** 参加前の行き止まりの画面 (ルームが無い、読み込めない)。文言は textContent で描く。 */
export const renderMessage = (root: HTMLElement, text: string, isError = false): void => {
  const message = element("p", isError ? "error" : "entry-note", text);
  if (isError) message.setAttribute("role", "alert");
  root.replaceChildren(entryScreen(message));
};
