/** `__Host-` の cookie が求める属性 (Secure、Path=/、Domain なし) をすべて満たす。 */
export const COOKIE_ATTRIBUTES = "HttpOnly; Secure; SameSite=Lax; Path=/";

export const signingKey = (secret: string): Uint8Array => new TextEncoder().encode(secret);

/** `Cookie` ヘッダーから、名前が一致する cookie の値を取り出す。無ければ、空なら null。 */
export const readCookie = (cookieHeader: string | null, name: string): string | null => {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${name}=`)) {
      const value = trimmed.slice(name.length + 1);
      return value.length > 0 ? value : null;
    }
  }
  return null;
};

export const setCookie = (name: string, value: string, maxAgeSeconds: number): string =>
  `${name}=${value}; ${COOKIE_ATTRIBUTES}; Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`;

export const clearCookie = (name: string): string => setCookie(name, "", 0);
