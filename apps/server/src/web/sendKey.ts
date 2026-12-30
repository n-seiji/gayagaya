/** 本文の欄で、押すと送るキーか。改行は本文に入れられないので、修飾キーがあっても送る。 */
export const isSendKey = (event: Pick<KeyboardEvent, "key" | "isComposing" | "keyCode">): boolean =>
  // Safari は変換を確定する Enter の keydown を compositionend の後に出し、isComposing が false になる。keyCode 229 で見分ける。
  event.key === "Enter" && !event.isComposing && event.keyCode !== 229;
