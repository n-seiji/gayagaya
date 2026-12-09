import { appendAll, element } from "./dom";

/** ブランドのワードマーク。画像は使わず、文字だけで組む。 */
export const wordmark = (className = ""): HTMLElement => {
  const mark = element("span", `wordmark ${className}`.trim());
  return appendAll(mark, "nico", element("span", "wordmark-dash", "-"), "dou");
};
