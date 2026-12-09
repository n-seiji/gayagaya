import { appendAll, element } from "./dom";
import { TAGLINE } from "./texts";
import { wordmark } from "./wordmark";

/** 参加前の行き止まりの画面 (ルームが無い、読み込めない)。文言は textContent で描く。 */
export const renderMessage = (root: HTMLElement, text: string, isError = false): void => {
  const container = element("main", "app entry");
  const message = element("p", isError ? "error" : "entry-note", text);
  if (isError) message.setAttribute("role", "alert");
  appendAll(container, wordmark("wordmark-large"), element("p", "tagline", TAGLINE), message);
  root.replaceChildren(container);
};
