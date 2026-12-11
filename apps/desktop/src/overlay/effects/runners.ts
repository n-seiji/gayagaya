type Range = readonly [min: number, max: number];

type RunnerStyle = Readonly<{
  emoji: string;
  count: number;
  /** 1 は左から右、-1 は右から左へ走る。 */
  direction: 1 | -1;
  /** 走る帯の上端と下端 (画面の高さに対する %)。 */
  bandPercent: Range;
  sizePx: Range;
  /** 画面を横切るのにかかる時間 (ミリ秒)。 */
  crossMs: Range;
  /** 上下に揺らす幅 (px)。0 なら揺らさない。 */
  wobblePx: number;
}>;

/** 走り出す時刻をばらつかせる幅 (ミリ秒)。まとめて同時に出さない。 */
const MAX_START_DELAY_MS = 1200;

/** 絵文字が横切るための余白 (px)。大きい絵文字でも端の外から始めて端の外で終える。 */
const OFFSCREEN_MARGIN_PX = 200;

const WOBBLE_STEPS = 6;

const randomBetween = ([min, max]: Range): number => min + Math.random() * (max - min);

const wobbleOffsets = (wobblePx: number): number[] =>
  Array.from({ length: WOBBLE_STEPS + 1 }, (_, i) => (i % 2 === 0 ? 0 : wobblePx));

/**
 * 乗り物や生き物が、画面を横切って走る演出の共通部分。
 * 絵文字は左向きなので、右へ走るときは裏返す。
 */
const playRunners = (host: HTMLElement, style: RunnerStyle): void => {
  const layer = document.createElement("div");
  layer.className = "effect-layer";
  layer.setAttribute("aria-hidden", "true");
  host.appendChild(layer);
  setTimeout(() => layer.remove(), MAX_START_DELAY_MS + style.crossMs[1] + 200);

  const width = host.clientWidth;
  const height = host.clientHeight;
  const startX = style.direction === 1 ? -OFFSCREEN_MARGIN_PX : width + OFFSCREEN_MARGIN_PX;
  const endX = style.direction === 1 ? width + OFFSCREEN_MARGIN_PX : -OFFSCREEN_MARGIN_PX;
  const flip = style.direction === 1 ? " scaleX(-1)" : "";

  for (let i = 0; i < style.count; i += 1) {
    const node = document.createElement("span");
    node.className = "effect-runner";
    node.textContent = style.emoji;
    node.style.top = `${(randomBetween(style.bandPercent) / 100) * height}px`;
    node.style.fontSize = `${randomBetween(style.sizePx)}px`;
    layer.appendChild(node);

    const wobbles = wobbleOffsets(style.wobblePx);
    node.animate(
      wobbles.map((wobble, step) => ({
        transform: `translate(${startX + ((endX - startX) * step) / WOBBLE_STEPS}px, ${wobble}px)${flip}`,
      })),
      {
        duration: randomBetween(style.crossMs),
        delay: Math.random() * MAX_START_DELAY_MS,
        easing: "linear",
        fill: "backwards",
      },
    );
  }
};

/** 救急車 (設計書 8.5)。🚑 が右から左へ走り抜ける。 */
export const playAmbulanceEffect = (host: HTMLElement): void =>
  playRunners(host, {
    emoji: "🚑",
    count: 8,
    direction: -1,
    bandPercent: [10, 85],
    sizePx: [48, 88],
    crossMs: [1800, 2800],
    wobblePx: 0,
  });

/** パトカー (設計書 8.5)。🚓 が左から右へ走り抜ける。 */
export const playPoliceEffect = (host: HTMLElement): void =>
  playRunners(host, {
    emoji: "🚓",
    count: 8,
    direction: 1,
    bandPercent: [10, 85],
    sizePx: [48, 88],
    crossMs: [1800, 2800],
    wobblePx: 0,
  });

/** レーシングカー (設計書 8.5)。🏎️ が右から左へ、救急車よりずっと速く走り抜ける。 */
export const playRacecarEffect = (host: HTMLElement): void =>
  playRunners(host, {
    emoji: "🏎️",
    count: 12,
    direction: -1,
    bandPercent: [5, 90],
    sizePx: [40, 80],
    crossMs: [600, 1100],
    wobblePx: 0,
  });

/** カニ (設計書 8.5)。🦀 が画面の下の方を横歩きで渡り、小刻みに上下に揺れる。 */
export const playCrabEffect = (host: HTMLElement): void =>
  playRunners(host, {
    emoji: "🦀",
    count: 14,
    direction: -1,
    bandPercent: [70, 92],
    sizePx: [36, 72],
    crossMs: [4500, 7000],
    wobblePx: 10,
  });
