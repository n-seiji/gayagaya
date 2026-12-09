/** 打ち上げの演出が消えるまでの時間 (ミリ秒)。一番遅いロケットより長く取る。 */
const ROCKET_DURATION_MS = 5200;

/** 一度に出すロケットの数。 */
const ROCKET_COUNT = 24;

/**
 * 打ち上げ (設計書 8.5)。大小の 🚀 が画面の下から上へ飛ぶ。
 */
export const playRocketEffect = (host: HTMLElement): void => {
  const layer = document.createElement("div");
  layer.className = "effect-layer";
  layer.setAttribute("aria-hidden", "true");
  host.appendChild(layer);
  setTimeout(() => layer.remove(), ROCKET_DURATION_MS);

  const height = host.clientHeight;
  for (let i = 0; i < ROCKET_COUNT; i += 1) {
    const node = document.createElement("span");
    node.className = "effect-rocket";
    node.textContent = "🚀";
    node.style.left = `${Math.random() * 96}%`;
    node.style.bottom = "0px";
    node.style.fontSize = `${24 + Math.random() * 44}px`;
    layer.appendChild(node);

    const drift = -30 + Math.random() * 60;
    const rise = height + 120;
    node.animate(
      [
        { transform: "translate(0px, 0px) rotate(-45deg)", opacity: 0 },
        {
          transform: "translate(0px, 0px) rotate(-45deg)",
          opacity: 1,
          offset: 0.08,
        },
        {
          transform: `translate(${drift}px, ${-rise * 0.65}px) rotate(-45deg)`,
          opacity: 1,
          offset: 0.65,
        },
        {
          transform: `translate(${drift * 1.3}px, ${-rise}px) rotate(-45deg)`,
          opacity: 0,
        },
      ],
      {
        duration: 2600 + Math.random() * 1800,
        delay: Math.random() * 800,
        easing: "ease-out",
        fill: "backwards",
      },
    );
  }
};
