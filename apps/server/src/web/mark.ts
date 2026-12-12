import { MARK, type MarkFigure, type MarkPart, type MarkTone } from "@gayagaya/shared";

const SVG_NS = "http://www.w3.org/2000/svg";
const CLIP_ID = "mark-screen-clip";

const svgNode = <K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Readonly<Record<string, string | number>>,
  ...children: readonly Node[]
): SVGElementTagNameMap[K] => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  for (const child of children) node.appendChild(child);
  return node;
};

const toneClass = (base: string, tone: MarkTone): string => `${base} mark-${tone}`;

const part = (shape: MarkPart): SVGElement => {
  switch (shape.kind) {
    case "bar":
      return svgNode("rect", {
        x: shape.x,
        y: shape.y,
        width: shape.width,
        height: shape.height,
        rx: shape.height / 2,
        class: toneClass("mark-fill", shape.tone),
      });
    case "zigzag":
      return svgNode("path", {
        d: shape.d,
        "stroke-width": shape.strokeWidth,
        class: toneClass("mark-line", shape.tone),
      });
    case "heart":
      return svgNode("path", { d: shape.d, class: toneClass("mark-fill", shape.tone) });
  }
};

const figure = ({ tone, head, body, arms }: MarkFigure): SVGElement =>
  svgNode(
    "g",
    { class: toneClass(arms ? "mark-person mark-cheer" : "mark-person", tone) },
    svgNode("circle", { ...head, class: "mark-fill" }),
    svgNode("ellipse", { ...body, class: "mark-fill" }),
    ...(arms
      ? [svgNode("path", { d: arms.d, "stroke-width": arms.strokeWidth, class: "mark-line" })]
      : []),
  );

/**
 * アイコンの絵 (スクリーンに流れるコメントと、下の観客) を SVG にする。座標は shared の mark.ts、色と動きは CSS (`.mark-*`)。
 * 飾りなので読み上げからは外す (触れるボタンの名前は呼び出し側が持つ)。
 */
export const markSvg = (className: string): SVGSVGElement => {
  const { viewBox, screen, rows, audience } = MARK;
  const inset = screen.strokeWidth / 2;
  return svgNode(
    "svg",
    {
      viewBox: `${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`,
      class: className,
      "aria-hidden": "true",
      focusable: "false",
    },
    svgNode(
      "defs",
      {},
      svgNode(
        "clipPath",
        { id: CLIP_ID },
        svgNode("rect", {
          x: screen.x + inset,
          y: screen.y + inset,
          width: screen.width - screen.strokeWidth,
          height: screen.height - screen.strokeWidth,
          rx: screen.radius - inset,
        }),
      ),
    ),
    svgNode("rect", {
      x: screen.x,
      y: screen.y,
      width: screen.width,
      height: screen.height,
      rx: screen.radius,
      "stroke-width": screen.strokeWidth,
      class: "mark-screen",
    }),
    svgNode(
      "g",
      { "clip-path": `url(#${CLIP_ID})`, class: "mark-rows" },
      ...rows.map(({ parts }) => svgNode("g", { class: "mark-row" }, ...parts.map(part))),
    ),
    svgNode("g", { class: "mark-audience" }, ...audience.map(figure)),
  );
};
