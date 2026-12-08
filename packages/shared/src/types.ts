import type * as v from "valibot";
import type {
  commentSchema,
  createCommentRequestSchema,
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
