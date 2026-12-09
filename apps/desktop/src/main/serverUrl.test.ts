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
      message: "No server is set. Build the app with GAYAGAYA_SERVER_URL set.",
    });
  });

  it("指定があれば、パッケージの有無によらずそれを使う", () => {
    for (const packaged of [true, false]) {
      expect(
        resolveServerUrl({ packaged, configured: "https://gayagaya.example.workers.dev" }),
      ).toEqual({ ok: true, origin: "https://gayagaya.example.workers.dev" });
    }
  });

  it("末尾のスラッシュや空白は取り除き、origin だけにする", () => {
    expect(
      resolveServerUrl({ packaged: true, configured: " https://gayagaya.example.com/ " }),
    ).toEqual({
      ok: true,
      origin: "https://gayagaya.example.com",
    });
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

  describe("http と https", () => {
    it("パッケージ後は https だけを受け付け、http は鍵が平文で流れるので理由つきで断る", () => {
      expect(
        resolveServerUrl({ packaged: true, configured: "https://gayagaya.example.com" }).ok,
      ).toBe(true);
      for (const configured of ["http://gayagaya.example.com", "http://localhost:5180"]) {
        const result = resolveServerUrl({ packaged: true, configured });
        expect(result).toEqual({
          ok: false,
          message: expect.stringContaining("https"),
        });
      }
    });

    it("パッケージ前は https のほか、手元の http (localhost / 127.0.0.1) だけを受け付ける", () => {
      for (const configured of [
        "http://localhost:5180",
        "http://127.0.0.1:8787",
        "https://gayagaya.example.com",
      ]) {
        expect(resolveServerUrl({ packaged: false, configured }).ok).toBe(true);
      }
      for (const configured of ["http://gayagaya.example.com", "http://192.168.0.5:5180"]) {
        expect(resolveServerUrl({ packaged: false, configured }).ok).toBe(false);
      }
    });
  });
});
