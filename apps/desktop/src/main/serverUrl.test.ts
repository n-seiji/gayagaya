import { describe, expect, it } from "vitest";
import { resolveServerUrl } from "./serverUrl";

describe("resolveServerUrl", () => {
  it("パッケージ前で未指定なら手元の開発サーバーを使う", () => {
    expect(resolveServerUrl({ packaged: false, configured: "" })).toEqual({
      ok: true,
      origin: "http://localhost:5180",
    });
    expect(resolveServerUrl({ packaged: false, configured: undefined })).toEqual({
      ok: true,
      origin: "http://localhost:5180",
    });
  });

  it("パッケージ後で未指定なら推測せず、設定を促すエラーにする", () => {
    const result = resolveServerUrl({ packaged: true, configured: "  " });
    expect(result).toEqual({
      ok: false,
      message: "接続先が設定されていません。GAYA_SERVER_URL を指定してビルドしてください",
    });
  });

  it("指定があれば、パッケージの有無によらずそれを使う", () => {
    for (const packaged of [true, false]) {
      expect(
        resolveServerUrl({ packaged, configured: "https://gaya.example.workers.dev" }),
      ).toEqual({ ok: true, origin: "https://gaya.example.workers.dev" });
    }
  });

  it("末尾のスラッシュや空白は取り除き、origin だけにする", () => {
    expect(resolveServerUrl({ packaged: true, configured: " https://gaya.example.com/ " })).toEqual(
      {
        ok: true,
        origin: "https://gaya.example.com",
      },
    );
  });

  it("http(s) の origin でないものはエラーにする", () => {
    for (const configured of [
      "not a url",
      "ftp://example.com",
      "ws://example.com",
      "https://example.com/api",
      "https://example.com?x=1",
      "https://user:pass@example.com",
    ]) {
      const result = resolveServerUrl({ packaged: false, configured });
      expect(result.ok).toBe(false);
    }
  });
});
