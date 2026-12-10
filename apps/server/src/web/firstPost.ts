/**
 * 最初の 1 通の言い回し。「〇〇参戦！」にあたる到着の一言を、いろいろな言語で持つ。
 * 画面は英語のまま、ここの多言語さが各国の人を迎える代わりになる。
 * 本文は shared の検証を通る文字だけで作る。向きを上書きする文字 (U+2066–2069 など) は本文で使えないので、
 * 右から左の言語 (アラビア語) は、名前を後ろに置いて「!」が名前の左に付く自然な並びにする。
 */
export const FIRST_POST_TEMPLATES: readonly ((name: string) => string)[] = [
  (name) => `${name}参戦！`, // 日本語
  (name) => `${name} has entered the chat`, // 英語
  (name) => `${name}参战！`, // 中国語 (簡体字)
  (name) => `${name} 참전!`, // 韓国語
  (name) => `¡${name} ha llegado!`, // スペイン語
  (name) => `${name} entre en scène !`, // フランス語
  (name) => `${name} ist dabei!`, // ドイツ語
  (name) => `${name} è qui!`, // イタリア語
  (name) => `${name} chegou!`, // ポルトガル語
  (name) => `${name} आ गए!`, // ヒンディー語
  (name) => `وصل ${name}!`, // アラビア語
  (name) => `${name} มาแล้ว!`, // タイ語
  (name) => `${name} đã có mặt!`, // ベトナム語
  (name) => `${name} hadir!`, // インドネシア語
  (name) => `${name} geldi!`, // トルコ語
  (name) => `${name} amefika!`, // スワヒリ語
  (name) => `${name} с нами!`, // ロシア語
];

/** 乱数 (0 以上 1 未満を返す関数) で言い回しを 1 つ選び、ニックネームを入れる。テストで固定できるよう、乱数は外から渡す。 */
export const pickFirstLine = (random: () => number, nickname: string): string => {
  const index = Math.min(
    Math.floor(random() * FIRST_POST_TEMPLATES.length),
    FIRST_POST_TEMPLATES.length - 1,
  );
  return FIRST_POST_TEMPLATES[index]?.(nickname) ?? nickname;
};

export type Nudge = Readonly<{
  isActive: () => boolean;
  /** 消す。一度消したら戻さない。 */
  dismiss: () => void;
}>;

/** 「ここを押す」の案内を出している間だけ true の状態。消えたときに 1 度だけ onChange(false) で知らせる。 */
export const createNudge = (onChange: (active: boolean) => void): Nudge => {
  let active = true;
  return {
    isActive: () => active,
    dismiss: () => {
      if (!active) return;
      active = false;
      onChange(false);
    },
  };
};
