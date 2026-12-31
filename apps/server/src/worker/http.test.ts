import { SELF } from "cloudflare:test";
import { MAX_REQUEST_BODY_BYTES } from "@gayagaya/shared";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { allowSocket, parseJsonBody } from "./http";
import { ORIGIN } from "./test-helpers";

describe("API の JSON 応答", () => {
  it("成功の応答に nosniff が付く", async () => {
    const res = await SELF.fetch(`${ORIGIN}/api/config`);
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("エラーの応答にも nosniff が付く", async () => {
    const res = await SELF.fetch(`${ORIGIN}/api/nope`);
    expect(res.status).toBe(404);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });
});

describe("parseJsonBody", () => {
  /** Content-Length を付けずに、`chunks` 個までの塊を求められるたびに 1 つずつ渡す本文。 */
  const streamed = (chunks: number, chunk: Uint8Array) => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull: (controller) => {
        if (pulled === chunks) return controller.close();
        pulled += 1;
        controller.enqueue(chunk);
      },
    });
    return { request: new Request(ORIGIN, { method: "POST", body }), pulled: () => pulled };
  };

  it("長さを名乗らない大きな本文は、上限を超えたところで読むのをやめて断る", async () => {
    const { request, pulled } = streamed(1_000, new Uint8Array(1_024).fill(0x20));
    const result = await parseJsonBody(request, v.unknown());
    expect(result.ok).toBe(false);
    expect(pulled()).toBeLessThan(MAX_REQUEST_BODY_BYTES / 1_024 + 5);
  });

  it("文字の途中で分かれて届いた本文も、元のまま読む", async () => {
    const bytes = new TextEncoder().encode(JSON.stringify("こんにちは🎉"));
    let index = 0;
    const body = new ReadableStream<Uint8Array>({
      pull: (controller) => {
        if (index === bytes.length) return controller.close();
        controller.enqueue(bytes.slice(index, (index += 1)));
      },
    });
    const request = new Request(ORIGIN, { method: "POST", body });
    expect(await parseJsonBody(request, v.string())).toEqual({ ok: true, value: "こんにちは🎉" });
  });
});

describe("allowSocket", () => {
  it("CSP の接続先に、このホストの wss: だけを足す", () => {
    const page = new Response("x", {
      headers: {
        "Content-Security-Policy": "script-src 'self'; connect-src 'self'; base-uri 'none'",
      },
    });
    expect(allowSocket(page, "a.example").headers.get("Content-Security-Policy")).toBe(
      "script-src 'self'; connect-src 'self' wss://a.example; base-uri 'none'",
    );
  });

  it("CSP の無い応答には何も足さない", () => {
    expect(allowSocket(new Response("x"), "a.example").headers.has("Content-Security-Policy")).toBe(
      false,
    );
  });
});
