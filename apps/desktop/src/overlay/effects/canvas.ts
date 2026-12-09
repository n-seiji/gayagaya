import { prefersReducedMotion } from "../motion";

/**
 * canvas 演出の共通の再生処理。
 * canvas の生成と破棄、devicePixelRatio に合わせた大きさ、requestAnimationFrame のループを持つ。
 * 粒の動きは呼び出し側の `draw` が決める。
 */
export type CanvasEffectDraw = (
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  elapsedMs: number,
) => void;

/** 紙吹雪とクラッカーで使う色。 */
export const CONFETTI_COLORS = ["#68dec5", "#ffe078", "#ffffff", "#ff958a"] as const;

/** 粒の色を 1 つ選ぶ。 */
export const pickConfettiColor = (random: () => number): string =>
  CONFETTI_COLORS[Math.floor(random() * CONFETTI_COLORS.length)] ?? "#ffffff";

/** `durationMs` の間だけ canvas を出して `draw` を毎フレーム呼ぶ。 */
export const runCanvasEffect = (
  host: HTMLElement,
  durationMs: number,
  draw: CanvasEffectDraw,
): void => {
  if (prefersReducedMotion()) return;
  const canvas = document.createElement("canvas");
  canvas.className = "effect-canvas";
  canvas.setAttribute("aria-hidden", "true");
  const context = canvas.getContext("2d");
  if (!context) return;
  host.appendChild(canvas);

  let frame = 0;
  let stopped = false;
  const started = performance.now();
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    canvas.remove();
  };
  const timer = setTimeout(stop, durationMs);
  const tick = (now: number): void => {
    if (stopped) return;
    const elapsed = now - started;
    if (elapsed >= durationMs) {
      stop();
      return;
    }
    const width = host.clientWidth;
    const height = host.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    draw(context, width, height, elapsed);
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
};
