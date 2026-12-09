import type { Direction } from "@gayagaya/shared";

/**
 * 向きの矢印アイコン。24x24 の線画を自作する (方角や八卦の名前は出さない)。
 * まっすぐ・ジグザグ・カーブを混ぜ、オーバーレイの動きも同じ形を使う。
 */
const DIRECTION_ARROWS: Readonly<Record<Direction, readonly string[]>> = {
  rtl: ["M22 12H6", "M12 6l-6 6 6 6"],
  ltr: ["M2 12h16", "M12 6l6 6-6 6"],
  ttb: ["M12 2v4l-4 4 4 4-4 4 4 4", "M7 17l5 5 5-5"],
  btt: ["M5 21C14 21 18 16 18 4", "M13 9l5-5 5 5"],
  "tl-br": ["M3 3C5 13 8 15 17 17", "M12 17h5v-5"],
  "tr-bl": ["M21 3l-6 2 4 4-6 2 4 4-6 2", "M16 17h-5v-5"],
  "bl-tr": ["M3 21C11 21 19 14 21 3", "M16 8h5v-5"],
  "br-tl": ["M21 21L8 8", "M13 8H8v5"],
};

/** 読み上げ用の向きの名前。画面には出さない。 */
export const DIRECTION_ARIA: Readonly<Record<Direction, string>> = {
  rtl: "Flows right to left",
  ltr: "Flows left to right",
  ttb: "Flows top to bottom",
  btt: "Flows bottom to top",
  "tl-br": "Flows top left to bottom right",
  "tr-bl": "Flows top right to bottom left",
  "bl-tr": "Flows bottom left to top right",
  "br-tl": "Flows bottom right to top left",
};

const SVG_NS = "http://www.w3.org/2000/svg";

/** 向きの矢印アイコンを作る。 */
export const arrowIcon = (direction: Direction): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "arrow-icon");
  svg.setAttribute("aria-hidden", "true");
  for (const d of DIRECTION_ARROWS[direction]) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
};
