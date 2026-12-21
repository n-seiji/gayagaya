import { describe, expect, it } from "vitest";
import * as v from "valibot";
import {
  DEFAULT_TEXT_SIZE,
  MIN_SEALED_BODY_LENGTH,
  TEXT_SIZES,
  commentSchema,
  createCommentRequestSchema,
  isTextSize,
  sealedCommentSchema,
} from "./index";

describe("コメントの文字の大きさ", () => {
  it("選べるのは小・中・大の 3 つで、既定は今までと同じ中", () => {
    expect(TEXT_SIZES).toEqual(["small", "medium", "large"]);
    expect(DEFAULT_TEXT_SIZE).toBe("medium");
  });

  it("一覧にない値は選択肢として受け付けない", () => {
    for (const value of ["huge", "", "LARGE", 1, null, undefined]) {
      expect(isTextSize(value)).toBe(false);
    }
    for (const size of TEXT_SIZES) expect(isTextSize(size)).toBe(true);
  });
});

const validRequest = {
  // 封をした本文の形だけを満たす文字列 (ここは大きさの検証を見るので、開ける必要は無い)。
  body: "A".repeat(MIN_SEALED_BODY_LENGTH),
  direction: "rtl",
  clientId: "a3f3c1d2-5f74-4b8e-9f4a-2c1e6d7b8a90",
};

const validComment = {
  id: "c-1",
  body: "こんにちは",
  direction: "rtl",
  superchatAmount: null,
  flowSpeed: "normal",
  seq: 1,
  createdAt: 1000,
  user: { id: "u-1", name: "Aさん" },
};

describe("大きさのスキーマ", () => {
  it("投稿入力は全部の大きさを受け付け、省略時 (古い投稿ページ) は medium にする", () => {
    for (const textSize of TEXT_SIZES) {
      const result = v.safeParse(createCommentRequestSchema, { ...validRequest, textSize });
      expect(result.success).toBe(true);
      if (result.success) expect(result.output.textSize).toBe(textSize);
    }
    const omitted = v.safeParse(createCommentRequestSchema, validRequest);
    expect(omitted.success).toBe(true);
    if (omitted.success) expect(omitted.output.textSize).toBe(DEFAULT_TEXT_SIZE);
  });

  it("投稿入力で一覧外の大きさは落とす", () => {
    for (const textSize of ["huge", "", "LARGE", 2, null]) {
      expect(v.safeParse(createCommentRequestSchema, { ...validRequest, textSize }).success).toBe(
        false,
      );
    }
  });

  it("コメントは一覧の大きさを受け付け、大きさの無いもの (古いサーバー・古い記録) は medium として読む", () => {
    for (const textSize of TEXT_SIZES) {
      const result = v.safeParse(commentSchema, { ...validComment, textSize });
      expect(result.success).toBe(true);
      if (result.success) expect(result.output.textSize).toBe(textSize);
    }
    const old = v.safeParse(commentSchema, validComment);
    expect(old.success).toBe(true);
    if (old.success) expect(old.output.textSize).toBe(DEFAULT_TEXT_SIZE);
  });

  it("封をしたコメントも、一覧外の大きさは落とす", () => {
    const sealed = { ...validComment, body: "A".repeat(MIN_SEALED_BODY_LENGTH) };
    expect(v.safeParse(sealedCommentSchema, { ...sealed, textSize: "large" }).success).toBe(true);
    expect(v.safeParse(sealedCommentSchema, { ...sealed, textSize: "huge" }).success).toBe(false);
  });
});
