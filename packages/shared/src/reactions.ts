/** リアクションの種類と絵文字の定義 (設計書 4.5)。 */
export const REACTIONS = [
  { id: "clap", emoji: "👏", meaning: "拍手" },
  { id: "laugh", emoji: "😂", meaning: "笑い" },
  { id: "party", emoji: "🎉", meaning: "お祝い" },
  { id: "heart", emoji: "❤️", meaning: "いいね" },
  { id: "wow", emoji: "😮", meaning: "驚き" },
  { id: "thumbsup", emoji: "👍", meaning: "賛成" },
] as const;

export type Reaction = (typeof REACTIONS)[number];

export type ReactionId = Reaction["id"];

/** リアクションの種類の一覧 (`REACTIONS` から導出する)。 */
export const REACTION_IDS: readonly ReactionId[] = REACTIONS.map(({ id }) => id);

export const isReactionId = (value: string): value is ReactionId =>
  (REACTION_IDS as readonly string[]).includes(value);
