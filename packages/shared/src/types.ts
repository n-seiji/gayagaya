import type * as v from "valibot";
import type { participantEventSchema } from "./quiz";
import type { meSignedOutSchema } from "./roomAccess";
import type {
  commentSchema,
  createCommentRequestSchema,
  hostMessageSchema,
  meResponseSchema,
  participantMessageSchema,
  reactionCountsSchema,
  roomCreatedSchema,
  roomInfoSchema,
  sealedCommentSchema,
  serverEventSchema,
  sessionUserSchema,
} from "./schemas";

/** ホストアプリの中のコメント。本文は平文。 */
export type Comment = Readonly<v.InferOutput<typeof commentSchema>>;
/** サーバーを通るコメント。本文は封をしたままで、ホストアプリの main が開くまで読めない。 */
export type SealedComment = Readonly<v.InferOutput<typeof sealedCommentSchema>>;
export type SessionUser = Readonly<v.InferOutput<typeof sessionUserSchema>>;
export type ServerEvent = Readonly<v.InferOutput<typeof serverEventSchema>>;
export type HostMessage = Readonly<v.InferOutput<typeof hostMessageSchema>>;
export type ParticipantEvent = Readonly<v.InferOutput<typeof participantEventSchema>>;
export type ParticipantMessage = Readonly<v.InferOutput<typeof participantMessageSchema>>;

/** 検証後の投稿入力。 */
export type CreateCommentInput = Readonly<v.InferOutput<typeof createCommentRequestSchema>>;

/** リアクションの回数 (種類 → 回数)。配信イベントと送信の両方で使う。 */
export type ReactionCounts = Readonly<v.InferOutput<typeof reactionCountsSchema>>;

export type RoomCreated = Readonly<v.InferOutput<typeof roomCreatedSchema>>;
export type RoomInfo = Readonly<v.InferOutput<typeof roomInfoSchema>>;
/** 参加と `me` の応答。worker が組み立て、投稿ページが検証して読む。 */
export type MeResponse = Readonly<v.InferOutput<typeof meResponseSchema>>;
export type MeSignedOutResponse = Readonly<v.InferOutput<typeof meSignedOutSchema>>;
