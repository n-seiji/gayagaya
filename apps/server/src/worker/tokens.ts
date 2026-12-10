const encoder = new TextEncoder();

const toBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

/** `byteLength` バイトの暗号論的乱数を base64url (パディング無し) にする。 */
export const randomBase64Url = (byteLength: number): string =>
  toBase64Url(crypto.getRandomValues(new Uint8Array(byteLength)));

/** SHA-256 を base64url (パディング無し) にしたもの。PKCE の `code_challenge` (S256) に使う。 */
export const sha256Base64Url = async (value: string): Promise<string> =>
  toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));

const toHex = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");

export const sha256Hex = async (value: string): Promise<string> =>
  toHex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));

/** HMAC-SHA-256 を hex にしたもの。秘密を知らない人は、値から元のメッセージを割り出せない。 */
export const hmacSha256Hex = async (secret: string, message: string): Promise<string> => {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
};

/**
 * 定数時間での文字列比較。SHA-256 で両者を等長のダイジェストにしてから
 * 全バイトを必ず比較する (early return しない) ことで、鍵の部分一致を
 * タイミングから推測されないようにする。
 */
export const timingSafeEqual = async (a: string, b: string): Promise<boolean> => {
  const [digestA, digestB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const viewA = new Uint8Array(digestA);
  const viewB = new Uint8Array(digestB);
  let diff = 0;
  for (let i = 0; i < viewA.length; i += 1) {
    diff |= (viewA[i] ?? 0) ^ (viewB[i] ?? 0);
  }
  // 空文字列での認証を防ぐため、空は常に不一致とする。
  return diff === 0 && a.length > 0 && b.length > 0;
};
