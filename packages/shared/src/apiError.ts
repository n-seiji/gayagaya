import * as v from "valibot";

/**
 * エラー応答の `code`。利用者に見せる文は、画面を出す側 (参加ページ、ホストアプリ) が端末の言語で持つ。
 * サーバーは閲覧者の言語を知らないので、文を訳さず、何が起きたかの印だけを添える。
 * `error` の英語の文は残す (ログと、`code` を知らない古いアプリのため)。
 */
export const API_ERROR_CODES = [
  "room-not-found",
  "room-creation-limited",
  "user-rate-limited",
  "post-ip-limited",
  "join-ip-limited",
  "sign-in-required",
  "not-joined",
  "invalid-request",
  "google-unavailable",
  "service-busy",
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export const isApiErrorCode = (value: unknown): value is ApiErrorCode =>
  API_ERROR_CODES.some((code) => code === value);

/** `code` は文字列で読み、知っているか (`isApiErrorCode`) は読む側が決める。新しいサーバーの未知の印で応答全体を落とさないため。 */
export const apiErrorResponseSchema = v.object({
  error: v.string(),
  code: v.optional(v.string()),
});
