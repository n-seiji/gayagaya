import { createRemoteJWKSet, errors, jwtVerify } from "jose";
import * as v from "valibot";
import { isEmailAllowed } from "./emailDomain";
import {
  GOOGLE_AUTHORIZE_URL,
  GOOGLE_ISSUERS,
  GOOGLE_JWKS_URL,
  GOOGLE_REQUEST_TIMEOUT_MS,
  GOOGLE_SCOPE,
  GOOGLE_TOKEN_URL,
  type GoogleCredentials,
} from "./googleConfig";
import { sha256Base64Url } from "./tokens";

/** Google の公開鍵。jose が取得した鍵を覚え、署名に知らない鍵が出たときだけ取り直す。 */
const googleKeys = createRemoteJWKSet(new URL(GOOGLE_JWKS_URL));

const tokenResponseSchema = v.object({ id_token: v.string() });

class TokenEndpointError extends Error {
  constructor(readonly status: number) {
    super(`Google's token endpoint answered HTTP ${status}`);
  }
}

/** Google の認可画面へ送る URL。PKCE (S256) と state を付ける。 */
export const buildAuthorizeUrl = async (
  input: Readonly<{
    clientId: string;
    redirectUri: string;
    state: string;
    verifier: string;
  }>,
): Promise<string> => {
  const url = new URL(GOOGLE_AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPE,
    state: input.state,
    code_challenge: await sha256Base64Url(input.verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return url.toString();
};

const exchangeCode = async (
  credentials: GoogleCredentials,
  code: string,
  verifier: string,
  redirectUri: string,
): Promise<string> => {
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
    }),
    signal: AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new TokenEndpointError(response.status);
  return v.parse(tokenResponseSchema, await response.json()).id_token;
};

/** ログに書いてよい失敗の理由。Google の応答の文やトークン、メールは入れない。 */
const safeReason = (error: unknown): string => {
  if (error instanceof TokenEndpointError) return `token endpoint HTTP ${error.status}`;
  if (error instanceof errors.JOSEError) return error.code;
  return error instanceof Error ? error.name : "unknown";
};

export type GoogleVerdict = "ok" | "domain" | "unverified" | "failed";

/**
 * 認可コードを ID トークンに換え、署名・発行元・宛先・期限・メール確認済みを確かめ、許可ドメインを照らす。
 * メールアドレスはこの関数の中だけで使い、結果 (合否) だけを返す。呼び出し側へは渡さない。
 */
export const authenticateWithGoogle = async (
  input: Readonly<{
    credentials: GoogleCredentials;
    code: string;
    verifier: string;
    redirectUri: string;
    allowedDomains: readonly string[];
  }>,
): Promise<GoogleVerdict> => {
  try {
    const idToken = await exchangeCode(
      input.credentials,
      input.code,
      input.verifier,
      input.redirectUri,
    );
    const { payload } = await jwtVerify(idToken, googleKeys, {
      algorithms: ["RS256"],
      issuer: [...GOOGLE_ISSUERS],
      audience: input.credentials.clientId,
    });
    if (payload["email_verified"] !== true) return "unverified";
    const email = payload["email"];
    if (typeof email !== "string") return "failed";
    return isEmailAllowed(email, input.allowedDomains.join(",")) ? "ok" : "domain";
  } catch (error) {
    console.error(`Google sign-in failed: ${safeReason(error)}`);
    return "failed";
  }
};
