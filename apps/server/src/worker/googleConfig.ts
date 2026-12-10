/** Google ログイン (OAuth 2.0 の認可コードフロー) の定数。 */

export const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
/** ID トークンの `iss`。Google は 2 つの表記を使う。 */
export const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"] as const;
/** `openid` は ID トークンを受け取るため、`email` はドメインを確かめるため。氏名やプロフィールは求めない。 */
export const GOOGLE_SCOPE = "openid email";

/** Google から戻る先。ホスト名はデプロイしてからでないと決まらないので、パスだけ固定してオリジンは要求から取る。 */
export const GOOGLE_CALLBACK_PATH = "/api/auth/google/callback";

/** 開始から完了まで (state の cookie) と、完了から参加まで (確認済みの cookie) の有効時間。 */
export const SIGN_IN_COOKIE_TTL_SECONDS = 10 * 60;

export const SIGN_IN_STATE_COOKIE = "__Host-gayagaya-gauth";
/** ルームごとに別の cookie にして、別のルームのログインが混ざらないようにする。 */
export const verifiedCookieName = (roomId: string): string => `__Host-gayagaya-gverified-${roomId}`;

/** 署名付きトークンの用途。同じ `SESSION_SECRET` で署名するので、`aud` を必ず確かめて取り違えを防ぐ。 */
export const SIGN_IN_STATE_AUDIENCE = "google-sign-in-state";
export const SIGN_IN_VERIFIED_AUDIENCE = "google-sign-in-verified";

export const STATE_BYTES = 24;
export const PKCE_VERIFIER_BYTES = 48;

export const GOOGLE_UNAVAILABLE_MESSAGE =
  "Google sign-in isn't set up on this server. Ask whoever runs it to add the Google credentials.";
export const SIGN_IN_EXPIRED_MESSAGE =
  "This sign-in expired. Open the room link again and sign in again.";
export const SIGN_IN_REQUIRED_MESSAGE =
  "Sign in with Google first. If you already did, it may have expired: reload this page.";

/** Google の資格情報。どちらかが無い、または空なら使えない。 */
export type GoogleCredentials = Readonly<{ clientId: string; clientSecret: string }>;

export const googleCredentials = (env: Env): GoogleCredentials | null => {
  // 生成された Env の型は、wrangler.jsonc の vars の空文字の型 (`""`) になっている。実際の値は文字列。
  const clientId: string = env.GOOGLE_CLIENT_ID;
  const clientSecret: string = env.GOOGLE_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
};

/** Google への通信の待ち時間 (ミリ秒)。 */
export const GOOGLE_REQUEST_TIMEOUT_MS = 10_000;
