import * as v from "valibot";
import {
  DEFAULT_FLOW_SPEED,
  DEFAULT_TEXT_SIZE,
  MAX_COMMENT_BODY_CHARS,
  MAX_REACTIONS_PER_REQUEST,
  NICKNAME_MAX_CHARS,
  TEXT_SIZES,
  isFlowSpeed,
  type FlowSpeed,
} from "./constants";
import { DEFAULT_DIRECTION, DIRECTIONS } from "./directions";
import { REACTION_IDS } from "./reactions";
import {
  quizAnswerParticipantMessageSchema,
  quizChoiceSchema,
  quizCloseHostMessageSchema,
  quizIdSchema,
  quizOpenHostMessageSchema,
} from "./quiz";
import { roomAccessSchema } from "./roomAccess";
import { publicKeySchema } from "./publicKey";
import { MAX_SEALED_BODY_LENGTH, MIN_SEALED_BODY_LENGTH } from "./sealedBody";
import { SUPERCHAT_AMOUNTS } from "./superchat";

/** コードポイント単位での文字数 (サロゲートペア絵文字等を1文字として数える)。 */
export const codePointLength = (value: string): number => Array.from(value).length;

/** 制御文字 (NUL・改行・タブなど)。 */
const CONTROL_CHARS = /\p{Cc}/u;
/** 書式文字 (ゼロ幅スペース・方向制御など)。名前では見た目の無い名前や表示の乱れの元になる。 */
const FORMAT_CHARS = /\p{Cf}/u;
/**
 * 表示の向きを上書きする文字 (U+202A–U+202E, U+2066–U+2069)。
 * 本文では \p{Cf} をまとめて禁じない: 絵文字の連結 (ZWJ) や異体字セレクタが要るため。
 */
const BIDI_CONTROL_CHARS = /[\u202A-\u202E\u2066-\u2069]/u;

/**
 * 利用者が書いた本文 (平文)。投稿ページが封をする前と、ホストアプリが封を開いた後に検証する。
 * サーバーは平文を見ないので、この検証はサーバーでは走らない。
 */
export const commentTextSchema = v.pipe(
  v.string(),
  v.trim(),
  v.check(
    (value) => codePointLength(value) >= 1 && codePointLength(value) <= MAX_COMMENT_BODY_CHARS,
    `Use 1–${MAX_COMMENT_BODY_CHARS} characters.`,
  ),
  v.check(
    (value) => !CONTROL_CHARS.test(value) && !BIDI_CONTROL_CHARS.test(value),
    "That comment has characters that can't be used.",
  ),
);

/**
 * 封をした本文 (`seal` の出力)。サーバーは中身を読めないので、確かめるのは形 (base64url と長さ) だけ。
 * 前後の空白を取り除いたり文字の種類を調べたりはしない。
 */
export const sealedBodySchema = v.pipe(
  v.string(),
  v.regex(/^[A-Za-z0-9_-]+$/, "The comment isn't valid."),
  v.minLength(MIN_SEALED_BODY_LENGTH, "The comment isn't valid."),
  v.maxLength(MAX_SEALED_BODY_LENGTH, "The comment isn't valid."),
  v.brand("SealedBody"),
);

export const directionSchema = v.picklist(DIRECTIONS, "Pick a valid direction.");

export const superchatAmountSchema = v.picklist(SUPERCHAT_AMOUNTS, "Pick a valid amount.");

export const flowSpeedSchema = v.custom<FlowSpeed>(isFlowSpeed, "Pick a valid speed.");

export const textSizeSchema = v.picklist(TEXT_SIZES, "Pick a valid size.");

/** コメント投稿リクエスト `{ body, direction, superchatAmount?, flowSpeed?, textSize?, clientId }`。`body` は封をした文字列。
 *  向きの省略時は既定の `rtl`、速度の省略時は `normal`、大きさの省略時は `medium`、金額の省略時は通常コメントの `null`。 */
export const createCommentRequestSchema = v.object({
  body: sealedBodySchema,
  direction: v.optional(directionSchema, DEFAULT_DIRECTION),
  superchatAmount: v.optional(superchatAmountSchema),
  flowSpeed: v.optional(flowSpeedSchema, DEFAULT_FLOW_SPEED),
  textSize: v.optional(textSizeSchema, DEFAULT_TEXT_SIZE),
  clientId: v.pipe(v.string(), v.uuid("Invalid comment ID.")),
});

const reactionCountSchema = v.pipe(
  v.number(),
  v.integer("Reaction counts must be whole numbers."),
  v.minValue(1, "Reaction counts must be at least 1."),
);

/** リアクションの回数 (種類 → 回数)。空、合計の上限超え、一覧にない種類は検証で落ちる。 */
export const reactionCountsSchema = v.pipe(
  v.record(v.picklist(REACTION_IDS, "Unknown reaction."), reactionCountSchema),
  v.check((counts) => Object.keys(counts).length > 0, "Send at least one reaction."),
  v.check(
    (counts) =>
      Object.values(counts).reduce<number>((sum, count) => sum + (count ?? 0), 0) <=
      MAX_REACTIONS_PER_REQUEST,
    `You can send up to ${MAX_REACTIONS_PER_REQUEST} reactions at once.`,
  ),
);

/** ルームの参加者。コメントの投稿者としても同じ形で載る。 */
export const sessionUserSchema = v.object({
  id: v.string(),
  name: v.string(),
});

const commentFields = {
  id: v.string(),
  direction: directionSchema,
  // スパチャの金額。null なら通常のコメント。
  superchatAmount: v.nullable(superchatAmountSchema),
  flowSpeed: flowSpeedSchema,
  // 文字の大きさ。大きさを持たない古いサーバーのコメントと、アプリの古い記録は medium として読む。
  textSize: v.optional(textSizeSchema, DEFAULT_TEXT_SIZE),
  seq: v.number(),
  createdAt: v.number(),
  user: sessionUserSchema,
};

/**
 * サーバーを通るコメント (本文は封をしたまま)。サーバーとホストアプリの間はこの形だけが流れる。
 * ホストアプリは封を開いて `commentSchema` の形にしてから、記録・表示する。
 */
export const sealedCommentSchema = v.object({ ...commentFields, body: sealedBodySchema });

/** ホストアプリの中のコメント (本文は平文)。サーバーには送らず、手元の記録と画面だけに使う。 */
export const commentSchema = v.object({ ...commentFields, body: v.string() });

export const createCommentResponseSchema = v.object({
  comment: sealedCommentSchema,
});

/** URL に載せるルーム ID。推測されない長さのランダム文字列 (URL-safe) だけを受け付ける。 */
export const roomIdSchema = v.pipe(
  v.string(),
  v.regex(/^[A-Za-z0-9_-]{16,64}$/, "Invalid room ID."),
);

/** `POST /api/rooms` の応答。`hostKey` はこの応答でしか渡さない。 */
export const roomCreatedSchema = v.object({
  roomId: roomIdSchema,
  hostKey: v.string(),
  joinUrl: v.string(),
  expiresAt: v.number(),
});

/** `GET /api/rooms/<roomId>` の応答。 */
export const roomInfoSchema = v.object({
  roomId: roomIdSchema,
  expiresAt: v.number(),
  // どの参加画面を出すかを決めるだけ。許可ドメインは載せない。
  access: roomAccessSchema,
  // 投稿ページが本文に封をする宛先 (ホストアプリの公開鍵)。
  publicKey: publicKeySchema,
});

/** 参加リクエスト `{ nickname }`。前後の空白は取り除いてから文字数を数える。 */
export const joinRequestSchema = v.object({
  nickname: v.pipe(
    v.string(),
    v.trim(),
    v.check(
      (value) => codePointLength(value) >= 1 && codePointLength(value) <= NICKNAME_MAX_CHARS,
      `Use 1–${NICKNAME_MAX_CHARS} characters.`,
    ),
    v.check(
      (value) => !CONTROL_CHARS.test(value) && !FORMAT_CHARS.test(value),
      "That name has characters that can't be used.",
    ),
  ),
});

/** 参加 (`join`) と `me` の応答。cookie が切れる時刻 (= ルームが消える時刻) を添える。 */
export const meResponseSchema = v.object({
  user: sessionUserSchema,
  expiresAt: v.number(),
});

export const wsTicketResponseSchema = v.object({
  ticket: v.string(),
});

/** サーバーからホストアプリへ流れるイベント。 */
export const serverEventSchema = v.variant("type", [
  // 接続直後に 1 回。アプリがまだ ack していないコメントを古い順に載せる。
  v.object({
    type: v.literal("snapshot"),
    comments: v.array(sealedCommentSchema),
  }),
  v.object({
    type: v.literal("comment"),
    comment: sealedCommentSchema,
  }),
  // 投稿者の情報は載せない (設計書 4.5)。
  v.object({
    type: v.literal("reaction"),
    counts: reactionCountsSchema,
  }),
  // 出題中に、参加者の答えをすぐ中継する。保存はしない。経過時間はサーバーの時計で測った、出題からの時間 (参加者の端末の時計は使わない)。
  // 出題が開いているあいだだけ届く (出題の無いルームのホストは、この種類のイベントを受け取らない)。
  v.object({
    type: v.literal("quiz-answer"),
    quizId: quizIdSchema,
    choice: quizChoiceSchema,
    user: sessionUserSchema,
    elapsedMs: v.pipe(v.number(), v.integer(), v.minValue(0)),
  }),
  // `quiz-open` への返事。送ってきたホストの接続だけに届く。受理したら参加者へ配る前に返す (最初の答えより必ず先にホストへ届く)。
  // 間隔が短すぎて捨てたときは accepted が false で、接続は閉じず、書き込みも配信もしない。
  v.object({
    type: v.literal("quiz-open-result"),
    quizId: quizIdSchema,
    accepted: v.boolean(),
  }),
  // いまつながっている参加者の接続の数。ホストがつながったときと、増減したときに届く。名前も ID も載せない。
  // 古いアプリ (0.0.7 まで) はこの種類を知らず、検証に落ちたメッセージとして捨てる (接続は切れない)。
  v.object({
    type: v.literal("participants"),
    count: v.pipe(v.number(), v.integer(), v.minValue(0)),
  }),
]);

/** ホストアプリからサーバーへ送るメッセージ。`ack` は seq 以下のコメントをサーバーが捨ててよい合図。 */
export const hostMessageSchema = v.variant("type", [
  v.object({
    type: v.literal("ack"),
    seq: v.pipe(v.number(), v.integer(), v.minValue(0)),
  }),
  quizOpenHostMessageSchema,
  quizCloseHostMessageSchema,
]);

/**
 * 参加者の WebSocket からサーバーへ送るメッセージ。リアクションと、クイズの答え。
 * リアクションには返信しない。サーバーから参加者へ流れるのはクイズのイベントだけ (`participantEventSchema`)。
 */
export const participantMessageSchema = v.variant("type", [
  v.object({
    type: v.literal("reactions"),
    counts: reactionCountsSchema,
  }),
  quizAnswerParticipantMessageSchema,
]);
