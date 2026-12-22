import type { DisplayInfo } from "../shared/types";

type DisplayTexts = Readonly<{
  displayNumber: (number: number) => string;
  primaryDisplayMark: string;
}>;

/** `index` は一覧での位置 (0 始まり)。同じ型番が並んでも見分けられるよう、名前の有無にかかわらず番号を付ける。 */
export const displayLabel = (display: DisplayInfo, index: number, texts: DisplayTexts): string => {
  const size = `${display.bounds.width}×${display.bounds.height}`;
  const number = texts.displayNumber(index + 1);
  const base = display.name ? `${number}: ${display.name} (${size})` : `${number} (${size})`;
  return display.primary ? `${base} ${texts.primaryDisplayMark}` : base;
};
