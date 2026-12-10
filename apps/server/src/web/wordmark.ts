import { TRAIL_MARK } from "@gayagaya/shared";
import { appendAll, element } from "./dom";
import { trailSvg } from "./trail";

/** ブランドのワードマーク。画像は使わず、文字だけで組む。 */
export const wordmark = (className = ""): HTMLElement =>
  element("span", `wordmark ${className}`.trim(), "gayagaya");

/** 上部のバーのブランド。ワードマークの横に署名の小さい形を置く。 */
export const brand = (): HTMLElement =>
  appendAll(element("span", "brand"), wordmark(), trailSvg(TRAIL_MARK, "trail trail-mark"));
