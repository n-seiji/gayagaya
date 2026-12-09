import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildWsUrl,
  HostConnection,
  nextBackoffMs,
  parseServerEvent,
  parseWsTicket,
  type ConnectionStatus,
} from "./connection";
import type { ServerEvent } from "@nico-dou/shared";

describe("buildWsUrl", () => {
  it("http のサーバー URL から ws の接続先を作る", () => {
    expect(buildWsUrl("http://localhost:5173", "ticket-1")).toBe(
      "ws://localhost:5173/api/host/ws?ticket=ticket-1",
    );
    expect(buildWsUrl("http://localhost:5173/", "ticket-1")).toBe(
      "ws://localhost:5173/api/host/ws?ticket=ticket-1",
    );
  });

  it("https は wss にし、チケットは URL 用に符号化する", () => {
    expect(buildWsUrl("https://example.workers.dev", "a/b+c=")).toBe(
      "wss://example.workers.dev/api/host/ws?ticket=a%2Fb%2Bc%3D",
    );
  });

  it("読めない URL や http/ws 以外のスキームは例外にする", () => {
    expect(() => buildWsUrl("not a url", "t")).toThrow();
    expect(() => buildWsUrl("ftp://example.com", "t")).toThrow();
  });
});

describe("nextBackoffMs", () => {
  it("1 秒から倍にし、最大 30 秒で止まる", () => {
    expect(nextBackoffMs(0)).toBe(1000);
    expect(nextBackoffMs(1000)).toBe(2000);
    expect(nextBackoffMs(2000)).toBe(4000);
    expect(nextBackoffMs(16000)).toBe(30000);
    expect(nextBackoffMs(30000)).toBe(30000);
  });
});

describe("parseServerEvent", () => {
  it("正しいイベントをそのまま返す", () => {
    const raw = JSON.stringify({
      type: "comment",
      comment: {
        id: "c-1",
        body: "やあ",
        direction: "rtl",
        superchatAmount: 500,
        flowSpeed: "slow",
        seq: 1,
        createdAt: 1000,
        user: { id: "u-1", name: "Aさん", email: "a@example.com" },
      },
    });
    expect(parseServerEvent(raw)).toEqual(JSON.parse(raw));
  });

  it("reaction イベントもそのまま返す", () => {
    const raw = JSON.stringify({ type: "reaction", counts: { clap: 2, heart: 1 } });
    expect(parseServerEvent(raw)).toEqual(JSON.parse(raw));
  });

  it("JSON でないもの、形の違うもの、未知の種類は null にする", () => {
    expect(parseServerEvent("not json")).toBeNull();
    expect(parseServerEvent(JSON.stringify({ type: "comment", comment: { id: 1 } }))).toBeNull();
    expect(parseServerEvent(JSON.stringify({ type: "unknown-kind" }))).toBeNull();
    expect(
      parseServerEvent(JSON.stringify({ type: "reaction", counts: { unknownkind: 1 } })),
    ).toBeNull();
    expect(
      parseServerEvent(
        JSON.stringify({
          type: "comment",
          comment: {
            id: "c-1",
            body: "向きが不正",
            direction: "diagonal",
            superchatAmount: null,
            seq: 1,
            createdAt: 1000,
            user: { id: "u-1", name: "Aさん", email: "a@example.com" },
          },
        }),
      ),
    ).toBeNull();
    // 速度が選択肢外のコメントも捨てる。
    expect(
      parseServerEvent(
        JSON.stringify({
          type: "comment",
          comment: {
            id: "c-1",
            body: "速度が不正",
            direction: "rtl",
            superchatAmount: null,
            flowSpeed: "very-fast",
            seq: 1,
            createdAt: 1000,
            user: { id: "u-1", name: "Aさん", email: "a@example.com" },
          },
        }),
      ),
    ).toBeNull();
  });
});

type SocketListener = (event: { data?: string }) => void;

class FakeSocket {
  static instances: FakeSocket[] = [];
  readonly listeners = new Map<string, SocketListener[]>();

  constructor(readonly url: string) {
    FakeSocket.instances.push(this);
  }

  addEventListener(type: string, listener: SocketListener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  emit(type: string, event: { data?: string } = {}): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  close(): void {
    this.emit("close");
  }
}

const flushMicrotasks = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

describe("HostConnection", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    FakeSocket.instances = [];
  });

  it("ticket 取得で 401 が返ったら再接続をやめて auth-error にする", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => new Response("{}", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("WebSocket", FakeSocket);
    const statuses: ConnectionStatus[] = [];
    const connection = new HostConnection({ onEvent: () => {}, onStatus: (s) => statuses.push(s) });

    connection.start({ serverUrl: "http://localhost:5173", hostToken: "wrong" });
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(120_000);

    expect(statuses).toEqual(["connecting", "auth-error"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(FakeSocket.instances).toHaveLength(0);
    connection.stop();
  });

  it("接続後に切れたらチケットを取り直して再接続し、検証に落ちたイベントは捨てる", async () => {
    vi.useFakeTimers();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let ticketNo = 0;
    const fetchMock = vi.fn(async () => {
      ticketNo += 1;
      return Response.json({ ticket: `t-${ticketNo}` });
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("WebSocket", FakeSocket as unknown as typeof WebSocket);
    const events: ServerEvent[] = [];
    const statuses: ConnectionStatus[] = [];
    const connection = new HostConnection({
      onEvent: (e) => events.push(e),
      onStatus: (s) => statuses.push(s),
    });

    connection.start({ serverUrl: "http://localhost:5173/", hostToken: "ok" });
    await flushMicrotasks();
    expect(FakeSocket.instances).toHaveLength(1);
    expect(FakeSocket.instances[0]?.url).toBe("ws://localhost:5173/api/host/ws?ticket=t-1");

    const socket = FakeSocket.instances[0] as FakeSocket;
    socket.emit("open");
    socket.emit("message", { data: JSON.stringify({ type: "delete", id: "c-1" }) });
    socket.emit("message", { data: "not json" });
    expect(events).toEqual([{ type: "delete", id: "c-1" }]);
    expect(errorSpy).toHaveBeenCalled();

    socket.emit("close");
    expect(statuses.at(-1)).toBe("disconnected");
    await vi.advanceTimersByTimeAsync(1000);
    await flushMicrotasks();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(FakeSocket.instances).toHaveLength(2);
    expect(FakeSocket.instances[1]?.url).toBe("ws://localhost:5173/api/host/ws?ticket=t-2");
    connection.stop();
  });
});

describe("parseWsTicket", () => {
  it("ticket 文字列を取り出す", () => {
    expect(parseWsTicket({ ticket: "abc" })).toBe("abc");
  });

  it("ticket が無い応答は null にする", () => {
    expect(parseWsTicket({})).toBeNull();
    expect(parseWsTicket({ ticket: 42 })).toBeNull();
    expect(parseWsTicket(null)).toBeNull();
  });
});
