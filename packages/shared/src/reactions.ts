/** リアクションの種類と絵文字の定義 (設計書 4.5)。 */
export const REACTIONS = [
  { id: "clap", emoji: "👏", meaning: "Clap" },
  { id: "laugh", emoji: "😂", meaning: "Laugh" },
  { id: "party", emoji: "🎉", meaning: "Celebrate" },
  { id: "heart", emoji: "❤️", meaning: "Love" },
  { id: "wow", emoji: "😮", meaning: "Wow" },
  { id: "thumbsup", emoji: "👍", meaning: "Agree" },
  { id: "rocket", emoji: "🚀", meaning: "Rocket" },
  { id: "ambulance", emoji: "🚑", meaning: "Ambulance" },
  { id: "police", emoji: "🚓", meaning: "Police car" },
  { id: "racecar", emoji: "🏎️", meaning: "Sports car" },
  { id: "crab", emoji: "🦀", meaning: "Crab" },
] as const;

export type Reaction = (typeof REACTIONS)[number];

export type ReactionId = Reaction["id"];

/** リアクションの種類の一覧 (`REACTIONS` から導出する)。 */
export const REACTION_IDS: readonly ReactionId[] = REACTIONS.map(({ id }) => id);

export const isReactionId = (value: string): value is ReactionId =>
  (REACTION_IDS as readonly string[]).includes(value);

/** コンボを数える直近の窓 (ミリ秒、設計書 8.5)。 */
export const COMBO_WINDOW_MS = 5000;
/** 窓の中にこの回数集まったら演出を出す。 */
export const COMBO_TRIGGER_COUNT = 10;
/** 演出の後に同じ種類が次の演出を出さない間隔 (ミリ秒)。 */
export const COMBO_COOLDOWN_MS = 10000;
/** ゲージを出す最低回数 (窓の中の回数)。 */
export const COMBO_GAUGE_MIN_COUNT = 3;
/** 全部盛りを数える演出の窓 (ミリ秒)。 */
export const JUMBO_WINDOW_MS = 30000;
/** 窓の中で演出が成立した種類数がこの数以上なら全部盛りを出す。 */
export const JUMBO_TRIGGER_KIND_COUNT = 4;
/** 全部盛りを出してから次を出さない間隔 (ミリ秒)。 */
export const JUMBO_COOLDOWN_MS = 60000;
