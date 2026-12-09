const FADE_IN_MS = 400;
const FADE_OUT_MS = 700;
const PULSE_MS = 900;

const prefersReducedMotion = (): boolean =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** FEVER 中の見た目 (設計書 8.7)。縁の光とバッジを重ね、終わるときは薄めて消す。 */
export const createFeverLayer = (
  stage: HTMLElement,
): Readonly<{ enter(): void; leave(): void }> => {
  let shown: readonly HTMLElement[] = [];

  const enter = (): void => {
    if (shown.length > 0) return;
    const frame = document.createElement("div");
    frame.className = "fever-frame";
    const badge = document.createElement("div");
    badge.className = "fever-badge";
    badge.textContent = "🔥 FEVER";
    for (const node of [frame, badge]) {
      node.setAttribute("aria-hidden", "true");
      stage.append(node);
      node.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: FADE_IN_MS,
        easing: "ease-out",
        fill: "backwards",
      });
    }
    // 動きを減らす設定のときは脈打たせない。
    if (!prefersReducedMotion()) {
      frame.animate([{ opacity: 0.6 }, { opacity: 1 }], {
        duration: PULSE_MS,
        delay: FADE_IN_MS,
        easing: "ease-in-out",
        direction: "alternate",
        iterations: Number.POSITIVE_INFINITY,
        fill: "backwards",
      });
    }
    shown = [frame, badge];
    stage.classList.add("is-fever");
  };

  const leave = (): void => {
    const leaving = shown;
    shown = [];
    stage.classList.remove("is-fever");
    for (const node of leaving) {
      const fade = node.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: FADE_OUT_MS,
        easing: "ease-in",
        fill: "forwards",
      });
      fade.onfinish = () => node.remove();
    }
  };

  return { enter, leave };
};
