/** 草の演出が消えるまでの時間 (ミリ秒)。一番遅い要素より長く取る。 */
const LAUGH_DURATION_MS = 5500;

/** 流れる「wwwwww」のレーン数。 */
const LAUGH_LANE_COUNT = 8;

/**
 * 草 (設計書 8.5)。「w」が画面の下端から一斉に生え、
 * 「wwwwww」が全レーンを右から左へ流れる。
 */
export const playLaughEffect = (host: HTMLElement): void => {
  const layer = document.createElement("div");
  layer.className = "effect-layer";
  layer.setAttribute("aria-hidden", "true");
  host.appendChild(layer);
  setTimeout(() => layer.remove(), LAUGH_DURATION_MS);

  const width = host.clientWidth;

  // 下端から生える w。
  const sproutCount = Math.min(90, Math.max(24, Math.floor(width / 24)));
  for (let i = 0; i < sproutCount; i += 1) {
    const node = document.createElement("span");
    node.className = "effect-grass-w";
    node.textContent = "w";
    node.style.left = `${Math.random() * 100}%`;
    node.style.bottom = "0px";
    node.style.fontSize = `${26 + Math.random() * 22}px`;
    layer.appendChild(node);
    node.animate(
      [
        { transform: "scaleY(0)", opacity: 0 },
        { transform: "scaleY(1)", opacity: 1, offset: 0.25 },
        { transform: "scaleY(1)", opacity: 1, offset: 0.8 },
        { transform: "scaleY(0.6)", opacity: 0 },
      ],
      {
        duration: 2600 + Math.random() * 1200,
        delay: Math.random() * 700,
        easing: "ease-out",
        fill: "backwards",
      },
    );
  }

  // 右から左へ流れる wwwwww。
  for (let lane = 0; lane < LAUGH_LANE_COUNT; lane += 1) {
    const node = document.createElement("span");
    node.className = "effect-laugh-word";
    node.textContent = "wwwwww";
    node.style.top = `${6 + lane * 11}%`;
    node.style.fontSize = `${30 + Math.random() * 14}px`;
    layer.appendChild(node);
    node.animate(
      [{ transform: `translateX(${width}px)` }, { transform: `translateX(${-320}px)` }],
      {
        duration: 3200 + Math.random() * 1200,
        delay: lane * 140 + Math.random() * 300,
        easing: "linear",
        fill: "backwards",
      },
    );
  }
};
