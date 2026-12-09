import { element } from "./dom";

/** ブランドのワードマーク。画像は使わず、文字だけで組む。 */
export const wordmark = (className = ""): HTMLElement =>
  element("span", `wordmark ${className}`.trim(), "gayagaya");
