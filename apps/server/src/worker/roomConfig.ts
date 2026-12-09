import { ROOM_TTL_MS } from "@gayagaya/shared";

/** ルームの設定を置く Durable Object の KV のキー。 */
export const CONFIG_KEY = "config";

/** ルームが持つ設定。個人を特定する情報は置かない。 */
export type RoomConfig = Readonly<{
  createdAt: number;
  /** ホストキーの SHA-256 (hex)。キー自体は保存しない。 */
  hostKeyHash: string;
}>;

export const expiresAtOf = (config: RoomConfig): number => config.createdAt + ROOM_TTL_MS;

/** アラームが遅れても期限後は存在しないものとして扱う。 */
export const isExpired = (config: RoomConfig, now: number): boolean => now >= expiresAtOf(config);
