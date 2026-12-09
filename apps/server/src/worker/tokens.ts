const encoder = new TextEncoder();

/** `byteLength` バイトの暗号論的乱数を base64url (パディング無し) にする。 */
export const randomBase64Url = (byteLength: number): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
};

export const sha256Hex = async (value: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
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
