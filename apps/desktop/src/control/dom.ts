import { HALFWIDTH_VOICED_MARK } from "@gayagaya/shared";

/** 要素を作る。文字は必ず textContent で入れる (投稿された文字列を HTML として解釈しない)。 */
export const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

/**
 * 文字を足す。単位 ｶﾞﾔ の半角濁点だけを span に包み、次の文字との空きを CSS で詰められるようにする。
 * (半角濁点の字形は半角の升目 (0.5em) の左 0.2em ほどにしか無く、残りが空白のまま ﾔ との間に入る。macOS の日本語フォントで確かめた。)
 */
export const appendGayaText = (parent: HTMLElement, text: string): void => {
  const parts = text.split(HALFWIDTH_VOICED_MARK);
  for (const [index, part] of parts.entries()) {
    if (index > 0) parent.appendChild(el("span", "voiced", HALFWIDTH_VOICED_MARK));
    parent.appendChild(document.createTextNode(part));
  }
};

export const button = (
  label: string,
  onClick: () => void,
  className?: string,
): HTMLButtonElement => {
  const node = el("button", className, label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
};

export const formatTime = (epochMs: number): string =>
  new Date(epochMs).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
