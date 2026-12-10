import type { GoogleSignInError } from "@gayagaya/shared";
import { entryScreen } from "./entry";
import { element } from "./dom";
import { LANDING_NOTE, SIGN_IN_ERROR_TEXTS } from "./texts";

/** `/r/<ルーム ID>` 以外の画面。ルームはここから作れない。 */
export const renderLanding = (root: HTMLElement, error: GoogleSignInError | null = null): void => {
  const body: HTMLElement[] = [];
  // Google ログインの state が切れて戻す先のルームが分からないとき、サーバーが `/?error=expired` で送ってくる。
  if (error) {
    const message = element("p", "error", SIGN_IN_ERROR_TEXTS[error]);
    message.setAttribute("role", "alert");
    body.push(message);
  }
  body.push(element("p", "entry-note", LANDING_NOTE));
  root.replaceChildren(entryScreen(...body));
};
