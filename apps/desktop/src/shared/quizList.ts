import type { PreparedQuiz } from "./types";

/** 同じ ID があれば中身だけ置き換え (並びは変えない)、無ければ末尾に足す。 */
export const upsertQuiz = (
  list: readonly PreparedQuiz[],
  quiz: PreparedQuiz,
): readonly PreparedQuiz[] =>
  list.some((item) => item.id === quiz.id)
    ? list.map((item) => (item.id === quiz.id ? quiz : item))
    : [...list, quiz];

/** 無い ID なら、同じ配列をそのまま返す。 */
export const removeQuiz = (list: readonly PreparedQuiz[], id: string): readonly PreparedQuiz[] =>
  list.some((item) => item.id === id) ? list.filter((item) => item.id !== id) : list;

/** `toIndex` は動かしたあとの並びでの位置。範囲の外は端に丸める。動かないときは同じ配列を返す。 */
export const moveQuiz = (
  list: readonly PreparedQuiz[],
  id: string,
  toIndex: number,
): readonly PreparedQuiz[] => {
  const from = list.findIndex((item) => item.id === id);
  const to = Math.min(Math.max(toIndex, 0), list.length - 1);
  const moved = list[from];
  if (!moved || from === to) return list;
  const rest = list.filter((item) => item.id !== id);
  return [...rest.slice(0, to), moved, ...rest.slice(to)];
};

/**
 * 次に出す番の問題。出した問題のうち一覧で一番後ろの、次の行。何も出していなければ最初の行。
 * 最後の行を出し終えたら undefined。飛ばした行へは戻らない (戻りたいときは、行を選んで出す)。
 */
export const turnQuiz = (
  list: readonly PreparedQuiz[],
  askedIds: readonly string[],
): PreparedQuiz | undefined =>
  list[list.reduce((last, item, index) => (askedIds.includes(item.id) ? index : last), -1) + 1];

/**
 * 「次の番」が無いときの案内の種類 (文は画面が言語ごとに持つ)。最後の行を出し終えても、前の行が残っていることがある (飛ばして出したとき)。
 * 全問出したときだけ「全部出した」と言い、残りがあるときは、行を選べば出し直せると伝える。
 */
export const turnEndKind = (
  list: readonly PreparedQuiz[],
  askedIds: readonly string[],
): "all-asked" | "end-of-list" =>
  list.every((item) => askedIds.includes(item.id)) ? "all-asked" : "end-of-list";

/**
 * 出題中の問題の ID。出した記録は一覧に残る ID だけなので、出題中の問題を消されると、最後の ID が前の問題に戻る。
 * それを「いま出している問題」と取り違えないよう、最後の ID が変わっても、前の最後が一覧から消えただけなら覚えた ID を保つ。
 */
export const trackOpenId = (
  openId: string | undefined,
  prevAskedIds: readonly string[],
  askedIds: readonly string[],
  list: readonly PreparedQuiz[],
): string | undefined => {
  const last = askedIds.at(-1);
  const prevLast = prevAskedIds.at(-1);
  if (openId === undefined) return last;
  if (last === prevLast) return openId;
  return prevLast === undefined || list.some((item) => item.id === prevLast) ? last : openId;
};

/** `overId` の行の前 (`after` が false) か後ろに `dragId` を落としたときの、動かしたあとの位置。 */
export const dropIndex = (
  list: readonly PreparedQuiz[],
  dragId: string,
  overId: string,
  after: boolean,
): number | null => {
  const from = list.findIndex((item) => item.id === dragId);
  const over = list.findIndex((item) => item.id === overId);
  if (from < 0 || over < 0) return null;
  const to = over + (after ? 1 : 0);
  return from < to ? to - 1 : to;
};
