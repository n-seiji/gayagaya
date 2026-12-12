import { describe, expect, it } from "vitest";
import { dataUrlToArrayBuffer } from "./dataUrl";

describe("dataUrlToArrayBuffer", () => {
  it("base64 の data URL をバイト列に戻す", () => {
    const buffer = dataUrlToArrayBuffer("data:audio/wav;base64,UklGRgA=");
    expect([...new Uint8Array(buffer)]).toEqual([0x52, 0x49, 0x46, 0x46, 0x00]);
  });

  it("base64 の data URL でなければ投げる", () => {
    expect(() => dataUrlToArrayBuffer("http://localhost/a.wav")).toThrow();
    expect(() => dataUrlToArrayBuffer("data:audio/wav,abc")).toThrow();
  });
});
