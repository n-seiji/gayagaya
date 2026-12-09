/** 中央表示 (設計書 8.5 の全部盛りと 8.6 の合計の節目で使う)。 */
export const playCenterText = (stage: HTMLElement, text: string, durationMs: number): void => {
  const layer = document.createElement("div");
  layer.className = "effect-center";
  layer.setAttribute("aria-hidden", "true");
  const node = document.createElement("span");
  node.className = "effect-jumbo-text";
  node.textContent = text;
  layer.appendChild(node);
  stage.appendChild(layer);
  setTimeout(() => layer.remove(), durationMs);
  node.animate(
    [
      { transform: "scale(0.5)", opacity: 0 },
      { transform: "scale(1.1)", opacity: 1, offset: 0.15 },
      { transform: "scale(1)", opacity: 1, offset: 0.25 },
      { transform: "scale(1)", opacity: 1, offset: 0.85 },
      { transform: "scale(1)", opacity: 0 },
    ],
    { duration: durationMs, easing: "ease-out", fill: "backwards" },
  );
};
