import { hmacSha256Hex } from "./tokens";

const CLIENT_IP_HEADER = "CF-Connecting-IP";
/**
 * ヘッダーが無いとき (ローカルの開発とテスト。Cloudflare 上では必ず付く) の代わりの値。
 * 全員が 1 つの区画を共有するので、ローカルでは 24 時間に 3 つしかルームを作れない。
 * `X-Forwarded-For` などは見ない。Cloudflare の外では利用者が自由に書けて、上限を避けられてしまう。
 */
const UNKNOWN_CLIENT_IP = "unknown";
/** 鍵の長さ (hex の文字数 = 128 ビット)。Durable Object の名前になるので、衝突しない長さを残す。 */
const KEY_HEX_CHARS = 32;
/** `SESSION_SECRET` は JWT の署名にも使うので、入力の頭に用途を付けて署名と混ざらないようにする。 */
const KEY_PURPOSE = "ip:";

/**
 * 呼び出し元の IP から、上限の記録に使う鍵を作る。IP そのものは保存もログ出力もしない。
 * HMAC にするのは、IPv4 は全部で 43 億通りしかなく、ただのハッシュでは鍵から IP を逆算できてしまうため。
 */
export const clientIpKey = async (request: Request, secret: string): Promise<string> => {
  const ip = request.headers.get(CLIENT_IP_HEADER)?.trim() || UNKNOWN_CLIENT_IP;
  return (await hmacSha256Hex(secret, `${KEY_PURPOSE}${ip}`)).slice(0, KEY_HEX_CHARS);
};
