import { describe, expect, it } from "vitest";
import * as v from "valibot";
import {
  DEFAULT_FLOW_SPEED,
  FLOW_SPEEDS,
  MIN_SEALED_BODY_LENGTH,
  commentSchema,
  createCommentRequestSchema,
  flowDurationMs,
  isFlowSpeed,
} from "./index";

describe("コメントの流れる速度", () => {
  it("標準は 6 秒で、遅いと速いはその前後の時間を返す", () => {
    expect(DEFAULT_FLOW_SPEED).toBe("normal");
    expect(flowDurationMs("slow")).toBe(9000);
    expect(flowDurationMs("normal")).toBe(6000);
    expect(flowDurationMs("fast")).toBe(4000);
    expect(flowDurationMs("ultrafast")).toBe(800);
  });

  it("選べるのは 4 つだけで、あとのものほど速い", () => {
    const speeds = Object.keys(FLOW_SPEEDS) as (keyof typeof FLOW_SPEEDS)[];
    expect(speeds).toEqual(["slow", "normal", "fast", "ultrafast"]);
    const durations = speeds.map(flowDurationMs);
    expect(durations).toEqual([...durations].sort((a, b) => b - a));
    expect(FLOW_SPEEDS.ultrafast.label).toBe("Ultrafast");
  });

  it("一覧にない値は選択肢として受け付けない", () => {
    expect(isFlowSpeed("very-fast")).toBe(false);
    expect(isFlowSpeed("")).toBe(false);
    expect(isFlowSpeed(null)).toBe(false);
    expect(isFlowSpeed("fast")).toBe(true);
    expect(isFlowSpeed("ultrafast")).toBe(true);
  });
});

const validRequest = {
  // 封をした本文の形だけを満たす文字列 (ここは速度の検証を見るので、開ける必要は無い)。
  body: "A".repeat(MIN_SEALED_BODY_LENGTH),
  direction: "rtl",
  clientId: "a3f3c1d2-5f74-4b8e-9f4a-2c1e6d7b8a90",
};

const validComment = {
  id: "c-1",
  body: "こんにちは",
  direction: "rtl",
  superchatAmount: null,
  seq: 1,
  createdAt: 1000,
  user: { id: "u-1", name: "Aさん" },
};

describe("速度のスキーマ", () => {
  it("投稿入力は全部の速度を受け付け、省略時は normal にする", () => {
    for (const speed of Object.keys(FLOW_SPEEDS)) {
      const result = v.safeParse(createCommentRequestSchema, { ...validRequest, flowSpeed: speed });
      expect(result.success).toBe(true);
      if (result.success) expect(result.output.flowSpeed).toBe(speed);
    }
    const omitted = v.safeParse(createCommentRequestSchema, validRequest);
    expect(omitted.success).toBe(true);
    if (omitted.success) expect(omitted.output.flowSpeed).toBe(DEFAULT_FLOW_SPEED);
  });

  it("投稿入力で一覧外の速度は落とす", () => {
    for (const flowSpeed of ["very-fast", "", "SLOW", 1, null]) {
      expect(v.safeParse(createCommentRequestSchema, { ...validRequest, flowSpeed }).success).toBe(
        false,
      );
    }
  });

  it("コメントも一覧の速度だけを受け付ける", () => {
    for (const speed of Object.keys(FLOW_SPEEDS)) {
      const result = v.safeParse(commentSchema, { ...validComment, flowSpeed: speed });
      expect(result.success).toBe(true);
      if (result.success) expect(result.output.flowSpeed).toBe(speed);
    }
    for (const flowSpeed of ["very-fast", "", 1, null]) {
      expect(v.safeParse(commentSchema, { ...validComment, flowSpeed }).success).toBe(false);
    }
    expect(v.safeParse(commentSchema, validComment).success).toBe(false);
  });
});
