import type * as v from "valibot";
import type {
  commentSchema,
  createCommentRequestSchema,
  hostMessageSchema,
  joinRequestSchema,
  meResponseSchema,
  reactionCountsSchema,
  roomCreatedSchema,
  roomInfoSchema,
  serverEventSchema,
  sessionUserSchema,
} from "./schemas";

export type Comment = Readonly<v.InferOutput<typeof commentSchema>>;
export type SessionUser = Readonly<v.InferOutput<typeof sessionUserSchema>>;
export type ServerEvent = Readonly<v.InferOutput<typeof serverEventSchema>>;
export type HostMessage = Readonly<v.InferOutput<typeof hostMessageSchema>>;

/** クライアントが送信する投稿入力 (direction は省略時は既定値になる)。 */
export type CreateCommentRequest = Readonly<v.InferInput<typeof createCommentRequestSchema>>;
/** 検証後の投稿入力。 */
export type CreateCommentInput = Readonly<v.InferOutput<typeof createCommentRequestSchema>>;

/** リアクションの回数 (種類 → 回数)。配信イベントと送信の両方で使う。 */
export type ReactionCounts = Readonly<v.InferOutput<typeof reactionCountsSchema>>;

export type RoomCreated = Readonly<v.InferOutput<typeof roomCreatedSchema>>;
export type RoomInfo = Readonly<v.InferOutput<typeof roomInfoSchema>>;
export type JoinRequest = Readonly<v.InferOutput<typeof joinRequestSchema>>;
/** 参加と `me` の応答。worker が組み立て、投稿ページが検証して読む。 */
export type MeResponse = Readonly<v.InferOutput<typeof meResponseSchema>>;
