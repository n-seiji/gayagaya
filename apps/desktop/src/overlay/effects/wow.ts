/** 驚きの演出が消えるまでの時間 (ミリ秒)。 */
const WOW_DURATION_MS = 2200;

/**
 * 驚き (設計書 8.5)。画面中央に大きな「!?」を出して、全体を一瞬揺らす。
 */
export const playWowEffect = (host: HTMLElement): void => {
  const layer = document.createElement("div");
  layer.className = "effect-center";
  layer.setAttribute("aria-hidden", "true");
  host.appendChild(layer);
  setTimeout(() => layer.remove(), WOW_DURATION_MS);

  const node = document.createElement("span");
  node.className = "effect-wow-text";
  node.textContent = "!?";
  layer.appendChild(node);
  node.animate(
    [
      { transform: "scale(0.3)", opacity: 0 },
      { transform: "scale(1.15)", opacity: 1, offset: 0.25 },
      { transform: "scale(1)", opacity: 1, offset: 0.4 },
      { transform: "scale(1)", opacity: 1, offset: 0.75 },
      { transform: "scale(1.05)", opacity: 0 },
    ],
    { duration: 1800, easing: "ease-out", fill: "backwards" },
  );

  // 全体 (コメントを含む stage) を一瞬揺らす。
  host.animate(
    [
      { transform: "translate(0px, 0px)" },
      { transform: "translate(-10px, 4px)" },
      { transform: "translate(9px, -4px)" },
      { transform: "translate(-6px, -2px)" },
      { transform: "translate(0px, 0px)" },
    ],
    { duration: 500, easing: "ease-out" },
  );
};
