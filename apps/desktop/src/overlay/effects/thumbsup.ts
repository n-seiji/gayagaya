/** スタンプの演出が消えるまでの時間 (ミリ秒)。 */
const THUMBSUP_DURATION_MS = 2400;

/**
 * スタンプ (設計書 8.5)。巨大な 👍 を中央に押し、波紋を広げる。
 */
export const playThumbsupEffect = (host: HTMLElement): void => {
  const layer = document.createElement("div");
  layer.className = "effect-center";
  layer.setAttribute("aria-hidden", "true");
  host.appendChild(layer);
  setTimeout(() => layer.remove(), THUMBSUP_DURATION_MS);

  // 波紋。中心から広がって消える円を 3 つ重ねる。
  for (let i = 0; i < 3; i += 1) {
    const ripple = document.createElement("div");
    ripple.className = "effect-ripple";
    layer.appendChild(ripple);
    ripple.animate(
      [
        { transform: "scale(0.2)", opacity: 0.9 },
        { transform: "scale(3.2)", opacity: 0 },
      ],
      {
        duration: 1100,
        delay: i * 180,
        easing: "ease-out",
        fill: "backwards",
      },
    );
  }

  const node = document.createElement("span");
  node.className = "effect-thumbsup";
  node.textContent = "👍";
  layer.appendChild(node);
  const tilt = -8 + Math.random() * 16;
  node.animate(
    [
      { transform: `scale(3) rotate(${tilt}deg)`, opacity: 0 },
      { transform: `scale(1) rotate(${tilt}deg)`, opacity: 1, offset: 0.2 },
      { transform: `scale(1.05) rotate(${tilt}deg)`, opacity: 1, offset: 0.3 },
      { transform: `scale(1) rotate(${tilt}deg)`, opacity: 1, offset: 0.75 },
      { transform: `scale(1.1) rotate(${tilt}deg)`, opacity: 0 },
    ],
    { duration: 1800, easing: "ease-out", fill: "backwards" },
  );
};
