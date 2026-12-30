/** 一覧の 1 行。`item` は、その行を作ったときの元の値。 */
type Row<T> = Readonly<{ element: HTMLElement; item: T }>;

export type KeyedRows<T> = Readonly<{
  /** 並びと中身を `items` に合わせる。変わらない行の要素は、外さずそのまま残す (フォーカスやスクロールを保つ)。 */
  sync: (items: readonly T[]) => void;
}>;

/**
 * 全部を作り直さず、増えた行・消えた行・中身が変わった行だけを触る一覧。
 * `same` が false の行は作り直して同じ位置に置く。位置が変わった行だけが動く。
 */
export const createKeyedRows = <T>(
  list: HTMLElement,
  options: Readonly<{
    keyOf: (item: T) => string;
    same: (a: T, b: T) => boolean;
    create: (item: T) => HTMLElement;
  }>,
): KeyedRows<T> => {
  const rows = new Map<string, Row<T>>();

  const drop = (nextByKey: ReadonlyMap<string, T>): void => {
    for (const [key, row] of rows) {
      const next = nextByKey.get(key);
      if (next !== undefined && options.same(row.item, next)) continue;
      row.element.remove();
      rows.delete(key);
    }
  };

  const sync = (items: readonly T[]): void => {
    drop(new Map(items.map((item) => [options.keyOf(item), item])));
    // 先頭から順に、あるべき要素が今の位置にあれば素通りし、無ければそこへ差し込む。
    let cursor: ChildNode | null = list.firstChild;
    for (const item of items) {
      const key = options.keyOf(item);
      const row = rows.get(key) ?? { element: options.create(item), item };
      rows.set(key, row);
      if (row.element === cursor) {
        cursor = cursor.nextSibling;
      } else {
        list.insertBefore(row.element, cursor);
      }
    }
  };
  return { sync };
};
