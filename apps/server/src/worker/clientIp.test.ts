import { describe, expect, it } from "vitest";
import { clientIpKey } from "./clientIp";
import { IP_HEADER } from "./test-helpers";

const SECRET = "test-secret-for-ip-keys";
const requestFrom = (ip?: string, host = "example.com"): Request =>
  new Request(`http://${host}/`, ip === undefined ? {} : { headers: { [IP_HEADER]: ip } });

const keyOf = (ip: string): Promise<string | null> => clientIpKey(requestFrom(ip), SECRET);

describe("clientIpKey", () => {
  it("同じ IP は同じ鍵、別の IP は別の鍵になり、鍵に IP は含まれない", async () => {
    const a = await keyOf("203.0.113.5");
    expect(await keyOf("203.0.113.5")).toBe(a);
    expect(await keyOf("203.0.113.6")).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
  });

  it("secret が違えば同じ IP でも別の鍵になる", async () => {
    const a = await keyOf("203.0.113.5");
    expect(await clientIpKey(requestFrom("203.0.113.5"), "other-secret")).not.toBe(a);
  });

  it("ローカルのホスト名への要求は、ヘッダーがあってもなくても鍵を作らない", async () => {
    for (const host of ["localhost:5193", "127.0.0.1:8787", "[::1]:8787"]) {
      expect(await clientIpKey(requestFrom(undefined, host), SECRET)).toBeNull();
      expect(await clientIpKey(requestFrom("203.0.113.5", host), SECRET)).toBeNull();
    }
  });

  it("ローカルでないホストでヘッダーが無いときは、IP のある要求とは別の、全員で 1 つの鍵になる", async () => {
    const none = await clientIpKey(requestFrom(), SECRET);
    expect(none).not.toBeNull();
    expect(await clientIpKey(requestFrom(), SECRET)).toBe(none);
    expect(await keyOf("203.0.113.5")).not.toBe(none);
    // localhost に見せかけた別のホスト名はローカル扱いにしない。
    expect(await clientIpKey(requestFrom(undefined, "localhost.example.com"), SECRET)).toBe(none);
  });
});

describe("clientIpKey の IPv6", () => {
  it("同じ /64 の別のアドレスは同じ鍵、別の /64 は別の鍵", async () => {
    const a = await keyOf("2001:db8:1:2:aaaa:bbbb:cccc:dddd");
    expect(await keyOf("2001:db8:1:2::1")).toBe(a);
    expect(await keyOf("2001:db8:1:3::1")).not.toBe(a);
    expect(await keyOf("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe(a);
  });

  it("省略形と完全な形、大文字小文字、先頭の 0 の有無は同じ鍵", async () => {
    const full = await keyOf("2001:0db8:0000:0000:0000:0000:0000:0001");
    expect(await keyOf("2001:db8::1")).toBe(full);
    expect(await keyOf("2001:DB8:0:0::1")).toBe(full);
    expect(await keyOf("2001:db8::")).toBe(full);
  });

  it("IPv4 射影 (::ffff:a.b.c.d) は IPv4 と同じ鍵", async () => {
    const v4 = await keyOf("203.0.113.5");
    expect(await keyOf("::ffff:203.0.113.5")).toBe(v4);
    expect(await keyOf("::ffff:cb00:7105")).toBe(v4);
    expect(await keyOf("::ffff:203.0.113.6")).not.toBe(v4);
  });

  it("壊れた入力でも落ちず、生の文字列を鍵の入力にする", async () => {
    for (const bad of ["not-an-ip", "1::2::3", "2001:db8:1:2:3:4:5:6:7", "gggg::1", "1:2:3"]) {
      const key = await keyOf(bad);
      expect(key).toMatch(/^[0-9a-f]{32}$/);
      expect(await keyOf(bad)).toBe(key);
    }
    expect(await keyOf("not-an-ip")).not.toBe(await keyOf("another-bad"));
  });
});
