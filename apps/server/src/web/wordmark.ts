import { TRAIL_MARK, WORDMARK } from "@gayagaya/shared";
import { appendAll, element } from "./dom";
import { trailSvg } from "./trail";

const SVG_NS = "http://www.w3.org/2000/svg";
const NAME = "gayagaya";

/**
 * ブランドのワードマーク。フォント Lilita One の輪郭を、字ごとに傾けてずらして並べた SVG (shared の wordmark.ts。出典もそこ)。
 * 色は CSS (`.wordmark-yellow` など) で決め、色の無い字は周りの文字色になる。
 */
export const wordmark = (className = ""): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${WORDMARK.width} ${WORDMARK.height}`);
  svg.setAttribute("class", `wordmark ${className}`.trim());
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", NAME);
  for (const letter of WORDMARK.letters) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", letter.path);
    if (letter.tone) path.setAttribute("class", `wordmark-${letter.tone}`);
    svg.appendChild(path);
  }
  return svg;
};

/** 上部のバーのブランド。ワードマークの横に署名の小さい形を置く。 */
export const brand = (): HTMLElement =>
  appendAll(element("span", "brand"), wordmark(), trailSvg(TRAIL_MARK, "trail trail-mark"));
