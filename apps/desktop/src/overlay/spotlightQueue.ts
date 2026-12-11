/**
 * 1 件ずつ出す順番待ち。`present` は 1 件を出して、片付ける関数を返す。
 * `waited` は、ほかの 1 件が出ている間に届いて待ったかどうか (空いているときに届いたものは `false`)。
 */
export const createSpotlightQueue = <T>(
  present: (item: T, waited: boolean) => () => void,
  displayMs: number,
): { enqueue(item: T): void } => {
  const queue: { item: T; waited: boolean }[] = [];
  let showing = false;

  const showNext = (): void => {
    const next = queue.shift();
    if (!next) {
      showing = false;
      return;
    }
    showing = true;
    const dismiss = present(next.item, next.waited);
    setTimeout(() => {
      dismiss();
      showNext();
    }, displayMs);
  };

  return {
    enqueue: (item) => {
      queue.push({ item, waited: showing });
      if (!showing) showNext();
    },
  };
};
