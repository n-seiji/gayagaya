import * as v from "valibot";
import { MAX_ALLOWED_DOMAINS, MAX_DOMAIN_CHARS, MAX_DOMAIN_LABEL_CHARS } from "./constants";

/** ルームへの入り方。`google` は Google ログイン済みの人だけがニックネームを決めて入れる。 */
export const ROOM_ACCESS_MODES = ["nickname", "google"] as const;
export type RoomAccess = (typeof ROOM_ACCESS_MODES)[number];
export const DEFAULT_ROOM_ACCESS: RoomAccess = "nickname";

export const roomAccessSchema = v.picklist(ROOM_ACCESS_MODES, "Pick a valid access mode.");

/**
 * Google ログインが終わったあと、`/r/<ルーム ID>?error=<コード>` で投稿ページに伝える失敗の種類。
 * `expired` だけは、戻す先のルームが分からないので、トップページ (`/?error=expired`) に付く。
 */
export const GOOGLE_SIGN_IN_ERRORS = [
  "denied",
  "domain",
  "unverified",
  "limited",
  "failed",
  "expired",
] as const;
export type GoogleSignInError = (typeof GOOGLE_SIGN_IN_ERRORS)[number];

export const isGoogleSignInError = (value: unknown): value is GoogleSignInError =>
  GOOGLE_SIGN_IN_ERRORS.some((code) => code === value);

const DOMAIN_LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;
/** メールのドメインになりうるのは、ドットで区切られた 2 つ以上のラベルを持つホスト名だけ。 */
const MIN_DOMAIN_LABELS = 2;

const isHostname = (value: string): boolean => {
  if (value.length > MAX_DOMAIN_CHARS) return false;
  const labels = value.split(".");
  return (
    labels.length >= MIN_DOMAIN_LABELS &&
    labels.every((label) => label.length <= MAX_DOMAIN_LABEL_CHARS && DOMAIN_LABEL.test(label))
  );
};

const allowedDomainSchema = v.pipe(
  v.string(),
  v.trim(),
  v.toLowerCase(),
  v.check(isHostname, "Use domains like example.com."),
);

/** 重複を取り除いた許可ドメインの一覧。空なら、どの Google アカウントでもよい。 */
export const allowedDomainsSchema = v.pipe(
  v.array(allowedDomainSchema),
  v.maxLength(MAX_ALLOWED_DOMAINS, `Use up to ${MAX_ALLOWED_DOMAINS} domains.`),
  v.transform((domains) => [...new Set(domains)]),
);

/** `POST /api/rooms` のリクエスト。本文は省略でき、そのときはニックネームだけで入るルームになる。 */
export const createRoomRequestSchema = v.pipe(
  v.object({
    access: v.optional(roomAccessSchema, DEFAULT_ROOM_ACCESS),
    allowedDomains: v.optional(allowedDomainsSchema),
  }),
  v.check(
    (request) => request.allowedDomains === undefined || request.access === "google",
    "Allowed domains only work with Google sign-in.",
  ),
);
export type CreateRoomRequest = Readonly<v.InferOutput<typeof createRoomRequestSchema>>;

/** `GET /api/config` の応答。デプロイした人が Google の資格情報を設定したかどうか。 */
export const serverConfigSchema = v.object({ googleSignIn: v.boolean() });
export type ServerConfig = Readonly<v.InferOutput<typeof serverConfigSchema>>;

/** `GET /api/rooms/<roomId>/me` が 401 のときの本文。`verified` は、Google ログイン済みで、ニックネームを決めれば入れるということ。 */
export const meSignedOutSchema = v.object({ error: v.string(), verified: v.boolean() });
