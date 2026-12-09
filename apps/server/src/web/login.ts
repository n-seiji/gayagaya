import { appendAll, element } from "./dom";
import { wordmark } from "./wordmark";

const TAGLINE = "画面にコメントを流そう";

/** 未ログインの画面。ワードマークと一言、Google ログインだけを置く。 */
export const renderLogin = (root: HTMLElement, errorText = ""): void => {
  const container = element("main", "app login");
  const link = element("a", "login-button", "Google でログイン");
  link.href = "/auth/google/start";
  appendAll(container, wordmark("wordmark-large"), element("p", "tagline", TAGLINE), link);
  if (errorText) {
    const error = element("p", "error");
    error.setAttribute("role", "alert");
    error.textContent = errorText;
    container.appendChild(error);
  }
  root.replaceChildren(container);
};
