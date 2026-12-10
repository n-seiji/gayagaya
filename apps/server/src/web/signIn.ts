import type { GoogleSignInError } from "@gayagaya/shared";
import { googleSignInUrl } from "./api";
import { appendAll, element } from "./dom";
import { SIGN_IN_ERROR_TEXTS, SIGN_IN_LABEL, SIGN_IN_NOTE, TAGLINE } from "./texts";
import { wordmark } from "./wordmark";

/** Google ログイン必須のルームの、参加前の画面。ボタンは Google へ進むただのリンク。 */
export const renderSignIn = (
  root: HTMLElement,
  roomId: string,
  error: GoogleSignInError | null,
): void => {
  const container = element("main", "app entry");
  const link = element("a", "primary-button", SIGN_IN_LABEL);
  link.href = googleSignInUrl(roomId);
  appendAll(container, wordmark("wordmark-large"), element("p", "tagline", TAGLINE));
  if (error) {
    const message = element("p", "error", SIGN_IN_ERROR_TEXTS[error]);
    message.setAttribute("role", "alert");
    container.appendChild(message);
  }
  appendAll(container, element("p", "entry-note", SIGN_IN_NOTE), link);
  root.replaceChildren(container);
};
