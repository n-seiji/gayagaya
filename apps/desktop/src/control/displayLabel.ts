import type { DisplayInfo } from "../shared/types";

type DisplayTexts = Readonly<{
  displayFallback: (number: number, size: string) => string;
  primaryDisplayMark: string;
}>;

/** `index` は一覧での位置 (0 始まり)。名前が空のディスプレイを番号で呼ぶのに使う。 */
export const displayLabel = (display: DisplayInfo, index: number, texts: DisplayTexts): string => {
  const size = `${display.bounds.width}×${display.bounds.height}`;
  const base = display.name ? `${display.name} (${size})` : texts.displayFallback(index + 1, size);
  return display.primary ? `${base} ${texts.primaryDisplayMark}` : base;
};
