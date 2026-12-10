import type { GoogleSignInError } from "@gayagaya/shared";
import { appendAll, element } from "./dom";
import { LANDING_NOTE, SIGN_IN_ERROR_TEXTS, TAGLINE } from "./texts";
import { wordmark } from "./wordmark";

/** `/r/<ルーム ID>` 以外の画面。ルームはここから作れない。 */
export const renderLanding = (root: HTMLElement, error: GoogleSignInError | null = null): void => {
  const container = element("main", "app entry");
  appendAll(container, wordmark("wordmark-large"), element("p", "tagline", TAGLINE));
  // Google ログインの state が切れて戻す先のルームが分からないとき、サーバーが `/?error=expired` で送ってくる。
  if (error) {
    const message = element("p", "error", SIGN_IN_ERROR_TEXTS[error]);
    message.setAttribute("role", "alert");
    container.appendChild(message);
  }
  container.appendChild(element("p", "entry-note", LANDING_NOTE));
  root.replaceChildren(container);
};
