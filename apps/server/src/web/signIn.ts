import type { GoogleSignInError } from "@gayagaya/shared";
import { googleSignInUrl } from "./api";
import { element } from "./dom";
import { entryScreen } from "./entry";
import { SIGN_IN_ERROR_TEXTS, SIGN_IN_LABEL, SIGN_IN_NOTE } from "./texts";

/** Google ログイン必須のルームの、参加前の画面。ボタンは Google へ進むただのリンク。 */
export const renderSignIn = (
  root: HTMLElement,
  roomId: string,
  error: GoogleSignInError | null,
): void => {
  const link = element("a", "primary-button", SIGN_IN_LABEL);
  link.href = googleSignInUrl(roomId);
  const body: HTMLElement[] = [];
  if (error) {
    const message = element("p", "error", SIGN_IN_ERROR_TEXTS[error]);
    message.setAttribute("role", "alert");
    body.push(message);
  }
  body.push(element("p", "entry-note", SIGN_IN_NOTE), link);
  root.replaceChildren(entryScreen(...body));
};
