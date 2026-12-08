/** ハートの演出が消えるまでの時間 (ミリ秒)。一番遅いハートより長く取る。 */
const HEART_DURATION_MS = 6500;

/** 一度に出すハートの数。 */
const HEART_COUNT = 64;

/**
 * ハート (設計書 8.5)。大小のハートが下から大量に湧き上がる。
 */
export const playHeartEffect = (host: HTMLElement): void => {
  const layer = document.createElement("div");
  layer.className = "effect-layer";
  layer.setAttribute("aria-hidden", "true");
  host.appendChild(layer);
  setTimeout(() => layer.remove(), HEART_DURATION_MS);

  const height = host.clientHeight;
  for (let i = 0; i < HEART_COUNT; i += 1) {
    const node = document.createElement("span");
    node.className = "effect-heart";
    node.textContent = "❤️";
    node.style.left = `${Math.random() * 96}%`;
    node.style.bottom = "0px";
    node.style.fontSize = `${18 + Math.random() * 40}px`;
    layer.appendChild(node);

    const sway = 12 + Math.random() * 36;
    const rise = height + 80;
    node.animate(
      [
        { transform: `translate(0px, 0px)`, opacity: 0 },
        { transform: `translate(${sway}px, ${-rise * 0.35}px)`, opacity: 1, offset: 0.15 },
        { transform: `translate(${-sway}px, ${-rise * 0.7}px)`, opacity: 1, offset: 0.6 },
        { transform: `translate(0px, ${-rise}px)`, opacity: 0 },
      ],
      {
        duration: 3000 + Math.random() * 2200,
        delay: Math.random() * 1200,
        easing: "ease-out",
        fill: "backwards",
      },
    );
  }
};
