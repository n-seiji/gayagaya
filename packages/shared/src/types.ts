import type * as v from "valibot";
import type {
  commentSchema,
  createCommentRequestSchema,
  meResponseSchema,
  reactionCountsSchema,
  serverEventSchema,
  userSchema,
} from "./schemas";

export type Comment = Readonly<v.InferOutput<typeof commentSchema>>;
export type User = Readonly<v.InferOutput<typeof userSchema>>;
export type ServerEvent = Readonly<v.InferOutput<typeof serverEventSchema>>;

/** クライアントが送信する投稿入力 (direction は省略時は既定値になる)。 */
export type CreateCommentRequest = Readonly<v.InferInput<typeof createCommentRequestSchema>>;
/** 検証後の投稿入力。 */
export type CreateCommentInput = Readonly<v.InferOutput<typeof createCommentRequestSchema>>;

/** リアクションの回数 (種類 → 回数)。配信イベントと送信の両方で使う。 */
export type ReactionCounts = Readonly<v.InferOutput<typeof reactionCountsSchema>>;

/** `/api/me` の応答。worker が組み立て、投稿ページが検証して読む。 */
export type MeResponse = Readonly<v.InferOutput<typeof meResponseSchema>>;
