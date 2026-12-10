import type { TrailShape } from "@gayagaya/shared";

const SVG_NS = "http://www.w3.org/2000/svg";

const svgNode = <K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Readonly<Record<string, string | number>>,
): SVGElementTagNameMap[K] => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
};

/**
 * 署名の図形 (文字が点にほどけて流れる 2 本の列) を SVG にする。色は CSS (`.trail-a`、`.trail-b`) で決める。参加ページの trail.ts と同じ (バンドルが別なので写して持つ)。
 * 点は流れる向きへ薄くなる。飾りなので読み上げからは外す。
 */
export const trailSvg = (shape: TrailShape, className: string): SVGSVGElement => {
  const svg = svgNode("svg", {
    viewBox: `0 0 ${shape.width} ${shape.height}`,
    class: className,
    "aria-hidden": "true",
    focusable: "false",
  });
  for (const row of shape.rows) {
    const group = svgNode("g", { class: `trail-${row.role}` });
    group.appendChild(
      svgNode("path", {
        d: row.stroke,
        "stroke-width": shape.strokeWidth,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );
    for (const [index, dot] of row.dots.entries()) {
      const fade = row.dots.length > 1 ? index / (row.dots.length - 1) : 0;
      group.appendChild(
        svgNode("circle", { ...dot, opacity: (1 - 0.65 * fade).toFixed(2), stroke: "none" }),
      );
    }
    svg.appendChild(group);
  }
  return svg;
};
