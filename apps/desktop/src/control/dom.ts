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

export const formatMoney = (amount: number): string => `¥${amount.toLocaleString("ja-JP")}`;

export const formatTime = (epochMs: number): string =>
  new Date(epochMs).toLocaleString("ja-JP", { hour12: false });
