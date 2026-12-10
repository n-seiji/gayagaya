import { TAGLINE, TRAIL_WIDE } from "@gayagaya/shared";
import { appendAll, element } from "./dom";
import { trailSvg } from "./trail";
import { wordmark } from "./wordmark";

/**
 * ルームに入る前の画面の骨組み。上半分に署名 (文字が点にほどけて流れる) を広げ、
 * 下にワードマーク、一言、画面ごとの中身を置く。
 */
export const entryScreen = (...body: readonly (Node | string)[]): HTMLElement => {
  const container = element("main", "app entry");
  const visual = element("div", "entry-visual");
  visual.appendChild(trailSvg(TRAIL_WIDE, "trail trail-wide"));
  const content = element("div", "entry-body");
  appendAll(content, wordmark("wordmark-large"), element("p", "tagline", TAGLINE), ...body);
  appendAll(container, visual, content);
  return container;
};
