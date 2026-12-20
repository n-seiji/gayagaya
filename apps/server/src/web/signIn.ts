import type { GoogleSignInError } from "@gayagaya/shared";
import { googleSignInUrl } from "./api";
import { element } from "./dom";
import { entryScreen } from "./entry";
import { t } from "./texts";

/** Google ログイン必須のルームの、参加前の画面。ボタンは Google へ進むただのリンク。 */
export const renderSignIn = (
  root: HTMLElement,
  roomId: string,
  error: GoogleSignInError | null,
): void => {
  const link = element("a", "primary-button", t.signInLabel);
  link.href = googleSignInUrl(roomId);
  const body: HTMLElement[] = [];
  if (error) {
    const message = element("p", "error", t.signInErrors[error]);
    message.setAttribute("role", "alert");
    body.push(message);
  }
  body.push(element("p", "entry-note", t.signInNote), link);
  root.replaceChildren(entryScreen(...body));
};
