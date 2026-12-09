import { describe, expect, it } from "vitest";
import { clientIpKey } from "./clientIp";
import { IP_HEADER } from "./test-helpers";

const SECRET = "test-secret-for-ip-keys";
const requestFrom = (ip?: string): Request =>
  new Request("http://example.com/", ip === undefined ? {} : { headers: { [IP_HEADER]: ip } });

describe("clientIpKey", () => {
  it("同じ IP は同じ鍵、別の IP は別の鍵になり、鍵に IP は含まれない", async () => {
    const a = await clientIpKey(requestFrom("203.0.113.5"), SECRET);
    expect(await clientIpKey(requestFrom("203.0.113.5"), SECRET)).toBe(a);
    expect(await clientIpKey(requestFrom("203.0.113.6"), SECRET)).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
  });

  it("secret が違えば同じ IP でも別の鍵になる", async () => {
    const a = await clientIpKey(requestFrom("203.0.113.5"), SECRET);
    expect(await clientIpKey(requestFrom("203.0.113.5"), "other-secret")).not.toBe(a);
  });

  it("ヘッダーが無いときは、IP のある要求とは別の、全員で 1 つの鍵になる", async () => {
    const none = await clientIpKey(requestFrom(), SECRET);
    expect(await clientIpKey(requestFrom(), SECRET)).toBe(none);
    expect(await clientIpKey(requestFrom("203.0.113.5"), SECRET)).not.toBe(none);
  });
});
