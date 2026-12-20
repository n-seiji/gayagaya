import { describe, expect, it } from "vitest";
import { removeChoice } from "./choiceEdit";

describe("選択肢を 1 つ消す", () => {
  it("消した後ろの選択肢が 1 つずつ前へ詰まる (文字は位置で決まるので、付け直しになる)", () => {
    expect(removeChoice({ choices: ["a", "b", "c", "d"], correct: null }, 1)).toEqual({
      choices: ["a", "c", "d"],
      correct: null,
    });
  });

  it("消したのが正解なら、正解を外す", () => {
    expect(removeChoice({ choices: ["a", "b", "c"], correct: 1 }, 1)).toEqual({
      choices: ["a", "c"],
      correct: null,
    });
  });

  it("正解より前を消したら、正解は同じ選択肢のまま 1 つ前の文字になる", () => {
    expect(removeChoice({ choices: ["a", "b", "c", "d"], correct: 3 }, 0)).toEqual({
      choices: ["b", "c", "d"],
      correct: 2,
    });
  });

  it("正解より後ろを消しても、正解は動かない", () => {
    expect(removeChoice({ choices: ["a", "b", "c"], correct: 0 }, 2)).toEqual({
      choices: ["a", "b"],
      correct: 0,
    });
  });

  it("2 つしかないときは消さない", () => {
    const two = { choices: ["a", "b"], correct: 1 };
    expect(removeChoice(two, 0)).toBe(two);
  });
});
