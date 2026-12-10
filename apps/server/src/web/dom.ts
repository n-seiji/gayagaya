import { HALFWIDTH_VOICED_MARK } from "@gayagaya/shared";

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

/**
 * 文字を足す。単位 ｶﾞﾔ の半角濁点だけを span に包み、次の文字との空きを CSS で詰められるようにする。
 * (半角濁点の字形は半角の升目 (0.5em) の左 0.2em ほどにしか無く、残りが空白のまま ﾔ との間に入る。macOS の日本語フォントで確かめた。)
 */
export const appendGayaText = (parent: HTMLElement, text: string): void => {
  const parts = text.split(HALFWIDTH_VOICED_MARK);
  for (const [index, part] of parts.entries()) {
    if (index > 0) parent.appendChild(element("span", "voiced", HALFWIDTH_VOICED_MARK));
    parent.appendChild(document.createTextNode(part));
  }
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
