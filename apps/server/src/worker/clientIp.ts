import { hmacSha256Hex } from "./tokens";

const CLIENT_IP_HEADER = "CF-Connecting-IP";
/** ヘッダーが無いときの代わりの値。全員が 1 つの区画を共有する (上限を避けるために消されても、緩まないほうに倒す)。 */
const UNKNOWN_CLIENT_IP = "unknown";
/** ローカルの開発 (`vite dev`、`wrangler dev`) が使うホスト名。 */
const LOCAL_HOSTNAMES: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** 鍵の長さ (hex の文字数 = 128 ビット)。Durable Object の名前になるので、衝突しない長さを残す。 */
const KEY_HEX_CHARS = 32;
/** `SESSION_SECRET` は JWT の署名にも使うので、入力の頭に用途を付けて署名と混ざらないようにする。 */
const KEY_PURPOSE = "ip:";

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const IPV6_GROUPS = 8;
const IPV6_PREFIX_GROUPS = 4;
const IPV4_MAPPED_MARKER = 0xffff;
const BYTE_MASK = 0xff;

/** `a.b.c.d` を 16 ビットの 2 つ分にする。壊れていれば undefined。 */
const ipv4ToGroups = (text: string): readonly number[] | undefined => {
  if (!IPV4.test(text)) return undefined;
  const bytes = text.split(".").map(Number);
  if (bytes.some((byte) => byte > BYTE_MASK)) return undefined;
  const [a = 0, b = 0, c = 0, d = 0] = bytes;
  return [(a << 8) | b, (c << 8) | d];
};

/** `::` を展開した 8 つの 16 ビット。壊れていれば undefined。 */
const ipv6Groups = (text: string): readonly number[] | undefined => {
  const parts = text.split("::");
  if (parts.length > 2) return undefined;
  const parseSide = (side: string): readonly number[] | undefined => {
    if (side === "") return [];
    const tokens = side.split(":");
    const last = tokens.at(-1) ?? "";
    const tail = last.includes(".") ? ipv4ToGroups(last) : undefined;
    if (last.includes(".") && !tail) return undefined;
    const head = tail ? tokens.slice(0, -1) : tokens;
    const numbers = head.map((token) =>
      /^[0-9a-f]{1,4}$/i.test(token) ? Number.parseInt(token, 16) : Number.NaN,
    );
    return numbers.some(Number.isNaN) ? undefined : [...numbers, ...(tail ?? [])];
  };
  const [left, right] = parts.map(parseSide);
  if (left === undefined) return undefined;
  if (parts.length === 1) return left.length === IPV6_GROUPS ? left : undefined;
  if (right === undefined || left.length + right.length >= IPV6_GROUPS) return undefined;
  return [
    ...left,
    ...Array.from({ length: IPV6_GROUPS - left.length - right.length }, () => 0),
    ...right,
  ];
};

/**
 * 上限を数える単位にそろえた文字列にする。IPv6 は家庭の回線でも /64 をまるごと持つので、
 * アドレス単位で数えると上限が意味を持たない。先頭の 4 つ (/64) だけを使う。
 * IPv4 射影 (`::ffff:a.b.c.d`) は IPv4 として数える。壊れた入力は、そのまま鍵の入力にする。
 */
const limitUnit = (raw: string): string => {
  if (IPV4.test(raw)) return raw;
  const groups = ipv6Groups(raw.replace(/%.*$/, ""));
  if (!groups) return raw;
  const mapped =
    groups.slice(0, 5).every((group) => group === 0) && groups[5] === IPV4_MAPPED_MARKER;
  if (mapped) {
    const [high = 0, low = 0] = groups.slice(6);
    return [high >> 8, high & BYTE_MASK, low >> 8, low & BYTE_MASK].join(".");
  }
  return `v6/${groups
    .slice(0, IPV6_PREFIX_GROUPS)
    .map((group) => group.toString(16))
    .join(":")}`;
};

/**
 * 呼び出し元から、上限の記録に使う鍵を作る。IP そのものは保存もログ出力もしない。
 * HMAC にするのは、IPv4 は全部で 43 億通りしかなく、ただのハッシュでは鍵から IP を逆算できてしまうため。
 *
 * null (上限を掛けない) になるのは、リクエスト先のホスト名がローカルのときだけ。ホスト名は
 * Cloudflare の端が検証するので、デプロイした Worker では利用者が偽れない。`CF-Connecting-IP` が無いことを
 * ローカルの印にはしない: 付かない経路があったとき、上限が全員ぶん外れてしまう。
 * ローカルでないのにヘッダーが無いときは、全員で 1 つの区画を共有する。
 * `X-Forwarded-For` などは見ない。Cloudflare の外では利用者が自由に書けて、上限を避けられてしまう。
 */
export const clientIpKey = async (request: Request, secret: string): Promise<string | null> => {
  if (LOCAL_HOSTNAMES.has(new URL(request.url).hostname)) return null;
  const ip = request.headers.get(CLIENT_IP_HEADER)?.trim() || UNKNOWN_CLIENT_IP;
  return (await hmacSha256Hex(secret, `${KEY_PURPOSE}${limitUnit(ip)}`)).slice(0, KEY_HEX_CHARS);
};
