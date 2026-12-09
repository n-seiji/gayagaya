import * as v from "valibot";
import {
  DEFAULT_FLOW_SPEED,
  MAX_COMMENT_BODY_CHARS,
  MAX_REACTIONS_PER_REQUEST,
  isFlowSpeed,
  type FlowSpeed,
} from "./constants";
import { DEFAULT_DIRECTION, DIRECTIONS } from "./directions";
import { REACTION_IDS } from "./reactions";
import { SUPERCHAT_AMOUNTS } from "./superchat";

/** コードポイント単位での文字数 (サロゲートペア絵文字等を1文字として数える)。 */
export const codePointLength = (value: string): number => Array.from(value).length;

const commentBodySchema = v.pipe(
  v.string(),
  v.trim(),
  v.check(
    (value) => codePointLength(value) >= 1 && codePointLength(value) <= MAX_COMMENT_BODY_CHARS,
    `コメントは 1〜${MAX_COMMENT_BODY_CHARS} 文字で入力してください`,
  ),
);

export const directionSchema = v.picklist(DIRECTIONS, "向きの指定が正しくありません");

export const superchatAmountSchema = v.picklist(
  SUPERCHAT_AMOUNTS,
  "スパチャの金額が正しくありません",
);

export const flowSpeedSchema = v.custom<FlowSpeed>(isFlowSpeed, "コメントの速度が正しくありません");

/** コメント投稿リクエスト `{ body, direction, superchatAmount?, flowSpeed?, clientId }`。
 *  向きの省略時は既定の `rtl`、速度の省略時は `normal`、金額の省略時は通常コメントの `null`。 */
export const createCommentRequestSchema = v.object({
  body: commentBodySchema,
  direction: v.optional(directionSchema, DEFAULT_DIRECTION),
  superchatAmount: v.optional(superchatAmountSchema),
  flowSpeed: v.optional(flowSpeedSchema, DEFAULT_FLOW_SPEED),
  clientId: v.pipe(v.string(), v.uuid("clientId が正しくありません")),
});

const reactionCountSchema = v.pipe(
  v.number(),
  v.integer("リアクションの回数は整数で指定してください"),
  v.minValue(1, "リアクションの回数は 1 以上で指定してください"),
);

/** リアクションの回数 (種類 → 回数)。空、合計の上限超え、一覧にない種類は検証で落ちる。 */
export const reactionCountsSchema = v.pipe(
  v.record(v.picklist(REACTION_IDS, "リアクションの種類が正しくありません"), reactionCountSchema),
  v.check((counts) => Object.keys(counts).length > 0, "リアクションを 1 つ以上指定してください"),
  v.check(
    (counts) =>
      Object.values(counts).reduce<number>((sum, count) => sum + (count ?? 0), 0) <=
      MAX_REACTIONS_PER_REQUEST,
    `リアクションは合計 ${MAX_REACTIONS_PER_REQUEST} 回まで送れます`,
  ),
);

/** リアクションリクエスト `{ counts }` (投稿ページが 1 秒ぶんをまとめて送る)。 */
export const createReactionRequestSchema = v.object({
  counts: reactionCountsSchema,
});

export const commentUserSchema = v.object({
  id: v.string(),
  name: v.string(),
  email: v.string(),
});

export const commentSchema = v.object({
  id: v.string(),
  body: v.string(),
  direction: directionSchema,
  // スパチャの金額。null なら通常のコメント。
  superchatAmount: v.nullable(superchatAmountSchema),
  flowSpeed: flowSpeedSchema,
  seq: v.number(),
  createdAt: v.number(),
  user: commentUserSchema,
});

export const userSchema = v.object({
  id: v.string(),
  name: v.string(),
  email: v.string(),
  superchatTotal: v.number(),
});

/** `/api/me` の応答。投稿ページが使う項目だけで、id は含まない。 */
export const meResponseSchema = v.object({
  user: v.object({
    name: v.string(),
    email: v.string(),
    superchatTotal: v.number(),
  }),
});

export const createCommentResponseSchema = v.object({
  comment: commentSchema,
  superchatTotal: v.number(),
});

export const apiErrorResponseSchema = v.object({
  error: v.string(),
});

/** サーバーからアプリへ流れるイベント。 */
export const serverEventSchema = v.variant("type", [
  v.object({
    type: v.literal("snapshot"),
    comments: v.array(commentSchema),
    users: v.array(userSchema),
  }),
  v.object({
    type: v.literal("comment"),
    comment: commentSchema,
  }),
  // 投稿者の情報は載せない (設計書 4.5)。
  v.object({
    type: v.literal("reaction"),
    counts: reactionCountsSchema,
  }),
  v.object({
    type: v.literal("delete"),
    id: v.string(),
  }),
  v.object({
    type: v.literal("user"),
    user: userSchema,
  }),
]);
