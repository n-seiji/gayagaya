import { DEFAULT_ROOM_ACCESS, ROOM_TTL_MS, type RoomAccess } from "@gayagaya/shared";

/** ルームの設定を置く Durable Object の KV のキー。 */
export const CONFIG_KEY = "config";

/** ルームが持つ設定。個人を特定する情報は置かない。 */
export type RoomConfig = Readonly<{
  createdAt: number;
  /** ホストキーの SHA-256 (hex)。キー自体は保存しない。 */
  hostKeyHash: string;
  /** ホストアプリの公開鍵 (base64url)。投稿ページがコメントの本文に封をする宛先。これが無い (公開鍵を渡さない旧版で作った) ルームは、封をできないので使えない。 */
  publicKey?: string;
  /** 参加方法。このフィールドが入る前に作られたルームには無く、ニックネームだけのルームとして扱う。 */
  access?: RoomAccess;
  /** `access` が google のときの許可ドメイン (小文字、重複なし)。空なら、どの Google アカウントでもよい。メールアドレスは保存しない。 */
  allowedDomains?: readonly string[];
}>;

export const accessOf = (config: RoomConfig): RoomAccess => config.access ?? DEFAULT_ROOM_ACCESS;

export const expiresAtOf = (config: RoomConfig): number => config.createdAt + ROOM_TTL_MS;

/** アラームが遅れても期限後は存在しないものとして扱う。 */
export const isExpired = (config: RoomConfig, now: number): boolean => now >= expiresAtOf(config);
