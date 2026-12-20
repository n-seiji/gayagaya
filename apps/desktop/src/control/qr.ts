import qrcode from "qrcode-generator";
import { t } from "./texts";

const SVG_NS = "http://www.w3.org/2000/svg";
/** 周りの余白 (モジュール数)。読み取りに最低 4 つ要る。 */
const QUIET_ZONE = 4;

/** 黒いモジュールを 1 本の path にまとめる (1 つずつ rect にすると重くなる)。 */
const darkModulesPath = (isDark: (row: number, col: number) => boolean, count: number): string => {
  const parts: string[] = [];
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (isDark(row, col)) parts.push(`M${col + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`);
    }
  }
  return parts.join("");
};

/** URL の QR コードを SVG で描く。文字列を HTML として解釈せず、DOM で組み立てる。 */
export const renderQr = (text: string): SVGSVGElement => {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const size = count + QUIET_ZONE * 2;

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", t.qrLabel);

  const background = document.createElementNS(SVG_NS, "rect");
  background.setAttribute("width", String(size));
  background.setAttribute("height", String(size));
  background.setAttribute("fill", "#fff");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute(
    "d",
    darkModulesPath((r, c) => qr.isDark(r, c), count),
  );
  path.setAttribute("fill", "#000");
  svg.append(background, path);
  return svg;
};
