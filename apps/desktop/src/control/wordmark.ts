import { WORDMARK } from "@gayagaya/shared";

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * ブランドのワードマーク。字形は shared の wordmark.ts (出典もそこ)。投稿ページの wordmark.ts と同じ (バンドルが別なので写して持つ)。
 * 色は CSS (`.wordmark-yellow` など) で決め、色の無い字は周りの文字色になる。
 */
export const wordmark = (): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${WORDMARK.width} ${WORDMARK.height}`);
  svg.setAttribute("class", "wordmark");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "gayagaya");
  for (const letter of WORDMARK.letters) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", letter.path);
    if (letter.tone) path.setAttribute("class", `wordmark-${letter.tone}`);
    svg.appendChild(path);
  }
  return svg;
};
