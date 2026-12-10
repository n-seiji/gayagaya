import type { Direction } from "@gayagaya/shared";

/** 向きを一覧で読める矢印にする。内部の値 (rtl など) はそのまま出さない。 */
export const DIRECTION_GLYPHS: Readonly<Record<Direction, string>> = {
  rtl: "←",
  ltr: "→",
  ttb: "↓",
  btt: "↑",
  "tl-br": "↘",
  "tr-bl": "↙",
  "bl-tr": "↗",
  "br-tl": "↖",
};
