import { describe, expect, it } from "vitest";
import { commentAppearance } from "./textStyle";

const sizeOf = (body: string): number => commentAppearance(body, null).size.fontSizePx;
const moodOf = (body: string, amount: 100 | null = null): string =>
  commentAppearance(body, amount).mood.id;

describe("commentAppearance size", () => {
  it("短いほど大きく、長いほど小さい", () => {
    const sizes = ["あ", "あ".repeat(15), "あ".repeat(40), "あ".repeat(100)].map(sizeOf);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    expect(new Set(sizes).size).toBe(4);
  });

  it("コードポイントで数える (絵文字を 2 文字に数えない)", () => {
    expect(sizeOf("😀".repeat(6))).toBe(sizeOf("あ".repeat(6)));
  });
});

describe("commentAppearance mood", () => {
  it("w・ｗ・草だけなら kusa", () => {
    for (const body of ["www", "ｗｗｗ", "草", "草草w"]) expect(moodOf(body)).toBe("kusa");
    expect(moodOf("wwwです")).toBe("plain");
  });

  it("8 が 3 つ以上だけなら clap", () => {
    expect(moodOf("88888888")).toBe("clap");
    expect(moodOf("８８８")).toBe("clap");
    expect(moodOf("88")).toBe("plain");
  });

  it("！が 2 つ以上で終わるか、！？を含むなら shout", () => {
    for (const body of ["すごい！！", "えっ!!", "え！？", "まじ?!ほんと"]) {
      expect(moodOf(body)).toBe("shout");
    }
    expect(moodOf("すごい！")).toBe("plain");
  });

  it("前後の空白は無視し、ふつうの文は plain", () => {
    expect(moodOf("  www  ")).toBe("kusa");
    expect(moodOf("なるほど")).toBe("plain");
  });

  it("スパチャの色は mood の色より優先する (色を変える mood は使わない)", () => {
    expect(moodOf("www", 100)).toBe("plain");
    expect(moodOf("すごい！！", 100)).toBe("shout");
  });
});
