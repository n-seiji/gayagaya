import { describe, expect, it } from "vitest";
import { TEXT_SIZES, type TextSize } from "@gayagaya/shared";
import { TEXT_SIZE_SCALES, commentAppearance } from "./textStyle";

const sizeOf = (body: string, textSize: TextSize = "medium"): number =>
  commentAppearance(body, null, textSize).size.fontSizePx;
const moodOf = (body: string, amount: 100 | null = null): string =>
  commentAppearance(body, amount, "medium").mood.id;

describe("commentAppearance size", () => {
  it("短いほど大きく、長いほど小さい", () => {
    const sizes = ["あ", "あ".repeat(15), "あ".repeat(40), "あ".repeat(100)].map((body) =>
      sizeOf(body),
    );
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

describe("commentAppearance の投稿者が選んだ大きさ", () => {
  it("中は今までと同じで、小・中・大の順に大きくなる", () => {
    expect([sizeOf("あ"), sizeOf("あ".repeat(15)), sizeOf("あ".repeat(100))]).toEqual([44, 34, 24]);
    for (const body of ["あ", "あ".repeat(15), "あ".repeat(40), "あ".repeat(100)]) {
      const sizes = TEXT_SIZES.map((textSize) => sizeOf(body, textSize));
      expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
      expect(new Set(sizes).size).toBe(3);
    }
  });

  it("文字数で決まる大きさに倍率を掛ける", () => {
    expect(sizeOf("あ", "small")).toBe(44 * 0.75);
    expect(sizeOf("あ", "large")).toBe(44 * 1.25);
    expect(sizeOf("あ".repeat(100), "small")).toBe(24 * 0.75);
  });

  it("大でも、弾幕で最も大きくなった文字の箱 (行の高さ 1.4) が斜めのレーンの間隔 120px に収まる", () => {
    const largestPx = sizeOf("あ", "large") * 1.5;
    expect(largestPx * 1.4).toBeLessThan(120);
    expect(TEXT_SIZE_SCALES.medium).toBe(1);
  });

  it("大きさは mood に関係しない", () => {
    for (const textSize of TEXT_SIZES) {
      expect(commentAppearance("www", null, textSize).mood.id).toBe("kusa");
    }
  });
});
