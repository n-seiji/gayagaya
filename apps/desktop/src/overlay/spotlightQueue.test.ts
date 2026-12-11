import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSpotlightQueue } from "./spotlightQueue";

const DISPLAY_MS = 5000;

describe("createSpotlightQueue", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const setup = () => {
    const shown: { item: string; waited: boolean }[] = [];
    const queue = createSpotlightQueue<string>((item, waited) => {
      shown.push({ item, waited });
      return () => {};
    }, DISPLAY_MS);
    return { shown, queue };
  };

  it("空いているときに来たものは、待たずに出る", () => {
    const { shown, queue } = setup();
    queue.enqueue("a");
    expect(shown).toEqual([{ item: "a", waited: false }]);
  });

  it("同時に 3 件来ると、先頭だけが待たず、残りは順番待ちを経て出る", () => {
    const { shown, queue } = setup();
    queue.enqueue("a");
    queue.enqueue("b");
    queue.enqueue("c");
    expect(shown.map((s) => s.item)).toEqual(["a"]);
    vi.advanceTimersByTime(DISPLAY_MS);
    vi.advanceTimersByTime(DISPLAY_MS);
    expect(shown).toEqual([
      { item: "a", waited: false },
      { item: "b", waited: true },
      { item: "c", waited: true },
    ]);
  });

  it("空いたあとに来たものは、また待たずに出る", () => {
    const { shown, queue } = setup();
    queue.enqueue("a");
    vi.advanceTimersByTime(DISPLAY_MS);
    queue.enqueue("b");
    expect(shown.at(-1)).toEqual({ item: "b", waited: false });
  });

  it("出ている間に絶え間なく届いても、待たずに出るのは最初の 1 件だけ", () => {
    const { shown, queue } = setup();
    for (let i = 0; i < 6; i += 1) {
      queue.enqueue(`t${i}`);
      vi.advanceTimersByTime(DISPLAY_MS - 1000);
    }
    vi.advanceTimersByTime(DISPLAY_MS * 6);
    expect(shown.filter((s) => !s.waited)).toHaveLength(1);
    expect(shown).toHaveLength(6);
  });

  it("表示時間が過ぎたら片付ける", () => {
    const dismiss = vi.fn();
    const queue = createSpotlightQueue<string>(() => dismiss, DISPLAY_MS);
    queue.enqueue("a");
    vi.advanceTimersByTime(DISPLAY_MS - 1);
    expect(dismiss).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(dismiss).toHaveBeenCalledTimes(1);
  });
});
