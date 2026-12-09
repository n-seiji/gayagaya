import { appendAll, element } from "./dom";
import { TAGLINE } from "./texts";
import { wordmark } from "./wordmark";

const LANDING_NOTE =
  "ルームは gayagaya のデスクトップアプリから作ります。ホストが見せる URL か QR コードから参加してください。";

/** `/r/<ルーム ID>` 以外の画面。ルームはここから作れない。 */
export const renderLanding = (root: HTMLElement): void => {
  const container = element("main", "app entry");
  appendAll(
    container,
    wordmark("wordmark-large"),
    element("p", "tagline", TAGLINE),
    element("p", "entry-note", LANDING_NOTE),
  );
  root.replaceChildren(container);
};
