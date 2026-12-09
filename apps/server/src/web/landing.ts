import { appendAll, element } from "./dom";
import { LANDING_NOTE, TAGLINE } from "./texts";
import { wordmark } from "./wordmark";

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
