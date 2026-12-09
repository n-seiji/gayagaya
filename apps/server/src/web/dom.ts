/** 投稿やサーバーの文字列は必ず textContent で描く (innerHTML は使わない)。 */
export const element = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
};

/** OS の「視差効果を減らす」設定。アニメーションは呼ぶ側がこれを見て省く。 */
export const prefersReducedMotion = (): boolean =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * 子をまとめて足す。`ParentNode.append` は Worker の型定義に上書きされて使えないため、appendChild で足す。
 */
export const appendAll = <P extends Node>(
  parent: P,
  ...children: readonly (Node | string)[]
): P => {
  for (const child of children) {
    parent.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return parent;
};
