import type { GoogleSignInError } from "@gayagaya/shared";
import { entryScreen } from "./entry";
import { element } from "./dom";
import { t } from "./texts";

/** `/r/<ルーム ID>` 以外の画面。ルームはここから作れない。 */
export const renderLanding = (root: HTMLElement, error: GoogleSignInError | null = null): void => {
  const body: HTMLElement[] = [];
  // Google ログインの state が切れて戻す先のルームが分からないとき、サーバーが `/?error=expired` で送ってくる。
  if (error) {
    const message = element("p", "error", t.signInErrors[error]);
    message.setAttribute("role", "alert");
    body.push(message);
  }
  body.push(element("p", "entry-note", t.landingNote));
  root.replaceChildren(entryScreen(...body));
};
