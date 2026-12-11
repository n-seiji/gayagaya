import * as v from "valibot";

/**
 * Worker が Durable Object へ WebSocket を中継するときに付ける、接続した人の素性。
 * Durable Object へ入る道は Worker だけで、Worker は経路ごとに `forwardSocket` でこのヘッダーを必ず上書きする
 * (クライアントが同じ名前のヘッダーを付けても、その値は残らない)。だから参加者が host を名乗れない。
 */
export const SOCKET_IDENTITY_HEADER = "X-Gayagaya-Socket-Identity";

/**
 * 接続の役割。ホストは認証済みのホストアプリ、参加者は cookie のセッションを持つ人。
 * 参加者には、ユーザー ID と IP の鍵 (null は上限を掛けない localhost) を添える。
 * 休止から戻っても読めるよう、接続の attachment にそのまま保存する。
 */
const socketIdentitySchema = v.variant("role", [
  v.object({ role: v.literal("host") }),
  v.object({
    role: v.literal("participant"),
    userId: v.pipe(v.string(), v.minLength(1)),
    ipKey: v.nullable(v.string()),
  }),
]);

export type SocketIdentity = Readonly<v.InferOutput<typeof socketIdentitySchema>>;

export const parseSocketIdentity = (raw: string | null): SocketIdentity | undefined => {
  if (raw === null) return undefined;
  try {
    const result = v.safeParse(socketIdentitySchema, JSON.parse(raw));
    return result.success ? result.output : undefined;
  } catch {
    return undefined;
  }
};

/** 休止から戻った接続の素性。attachment が無い・壊れているなら undefined (呼び出し側は閉じる)。 */
export const socketIdentityOf = (ws: WebSocket): SocketIdentity | undefined => {
  const result = v.safeParse(socketIdentitySchema, ws.deserializeAttachment());
  return result.success ? result.output : undefined;
};

/** 「その人の接続」を引くためのタグ。タグは 1 つ 256 文字までで、ユーザー ID は UUID。 */
export const userTag = (userId: string): string => `user:${userId}`;
