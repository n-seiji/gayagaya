import { MIN_SEALED_BODY_LENGTH, WS_PING, WS_PONG, type ServerEvent } from "@gayagaya/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HostConnection,
  nextBackoffMs,
  parseServerEvent,
  socketUrl,
  ticketUrl,
  type ConnectionConfig,
  type ConnectionStatus,
} from "./connection";

const config: ConnectionConfig = {
  serverUrl: "http://localhost:5180",
  roomId: "room-1",
  hostKey: "secret-host-key",
};

const validComment = {
  id: "c-1",
  // 封をした本文の形だけを満たす文字列。ここでは受信の検証を見るので、開ける必要は無い。
  body: "A".repeat(MIN_SEALED_BODY_LENGTH),
  direction: "rtl",
  superchatAmount: 500,
  flowSpeed: "slow",
  textSize: "large",
  seq: 1,
  createdAt: 1000,
  user: { id: "u-1", name: "Aさん" },
};

describe("ホスト用エンドポイントの URL", () => {
  it("ticket の取得先は接続先のスキームのまま、ルームのパスに作る", () => {
    expect(ticketUrl("https://gayagaya.example.com", "room-1")).toBe(
      "https://gayagaya.example.com/api/rooms/room-1/host/ws-ticket",
    );
  });

  it("WebSocket の接続先は http を ws、https を wss にし、ticket を URL 用に符号化する", () => {
    expect(socketUrl("http://localhost:5180", "room-1", "t-1")).toBe(
      "ws://localhost:5180/api/rooms/room-1/host/ws?ticket=t-1",
    );
    expect(socketUrl("https://gayagaya.example.com", "room-1", "a/b+c=")).toBe(
      "wss://gayagaya.example.com/api/rooms/room-1/host/ws?ticket=a%2Fb%2Bc%3D",
    );
  });
});

describe("nextBackoffMs", () => {
  it("1 秒から倍にし、最大 30 秒で止まる", () => {
    expect(nextBackoffMs(0)).toBe(1000);
    expect(nextBackoffMs(1000)).toBe(2000);
    expect(nextBackoffMs(16000)).toBe(30000);
    expect(nextBackoffMs(30000)).toBe(30000);
  });
});

describe("parseServerEvent", () => {
  it("snapshot・comment・reaction をそのまま返す", () => {
    for (const event of [
      { type: "snapshot", comments: [validComment] },
      { type: "comment", comment: validComment },
      { type: "reaction", counts: { clap: 2, heart: 1 } },
    ]) {
      expect(parseServerEvent(JSON.stringify(event))).toEqual(event);
    }
  });

  it("大きさの無いコメント (大きさを知らない古いサーバー) は medium として読む", () => {
    const { textSize: _textSize, ...oldComment } = validComment;
    expect(parseServerEvent(JSON.stringify({ type: "comment", comment: oldComment }))).toEqual({
      type: "comment",
      comment: { ...oldComment, textSize: "medium" },
    });
  });

  it("participants を読める。人数が整数でない・負のものは null", () => {
    expect(parseServerEvent(JSON.stringify({ type: "participants", count: 3 }))).toEqual({
      type: "participants",
      count: 3,
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(parseServerEvent(JSON.stringify({ type: "participants", count: -1 }))).toBeNull();
    expect(parseServerEvent(JSON.stringify({ type: "participants", count: 1.5 }))).toBeNull();
    vi.restoreAllMocks();
  });

  it("JSON でないもの、形の違うもの、旧設計のイベントは null にして記録する", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(parseServerEvent("not json")).toBeNull();
    expect(parseServerEvent(JSON.stringify({ type: "delete", id: "c-1" }))).toBeNull();
    expect(parseServerEvent(JSON.stringify({ type: "comment", comment: { id: 1 } }))).toBeNull();
    expect(
      parseServerEvent(
        JSON.stringify({ type: "comment", comment: { ...validComment, direction: "diagonal" } }),
      ),
    ).toBeNull();
    // 封をしていない (平文の) 本文は、旧版のサーバーが送ったものとして受け付けない。
    expect(
      parseServerEvent(
        JSON.stringify({ type: "comment", comment: { ...validComment, body: "やあ" } }),
      ),
    ).toBeNull();
    expect(console.error).toHaveBeenCalledTimes(5);
    vi.restoreAllMocks();
  });
});

type SocketListener = (event: { data?: string; code?: number }) => void;

class FakeSocket {
  static instances: FakeSocket[] = [];
  static readonly OPEN = 1;
  readonly listeners = new Map<string, SocketListener[]>();
  readonly sent: string[] = [];
  readyState = 0;

  constructor(readonly url: string) {
    FakeSocket.instances.push(this);
  }

  addEventListener(type: string, listener: SocketListener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  emit(type: string, event: { data?: string; code?: number } = {}): void {
    if (type === "open") this.readyState = FakeSocket.OPEN;
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  closed = false;

  close(): void {
    this.closed = true;
  }
}

const flushMicrotasks = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

type Recorded = {
  events: ServerEvent[];
  statuses: ConnectionStatus[];
  unauthorized: number;
  gone: number;
  policyViolations: number;
};

const setup = (fetchImpl: () => Promise<Response>) => {
  vi.useFakeTimers();
  const fetchMock = vi.fn(fetchImpl);
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("WebSocket", FakeSocket as unknown as typeof WebSocket);
  const recorded: Recorded = {
    events: [],
    statuses: [],
    unauthorized: 0,
    gone: 0,
    policyViolations: 0,
  };
  const connection = new HostConnection({
    onEvent: (e) => recorded.events.push(e),
    onStatus: (s) => recorded.statuses.push(s),
    onUnauthorized: () => (recorded.unauthorized += 1),
    onGone: () => (recorded.gone += 1),
    onPolicyViolation: () => (recorded.policyViolations += 1),
  });
  return { fetchMock, recorded, connection };
};

describe("HostConnection", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    FakeSocket.instances = [];
  });

  it("ticket 取得で 401 なら、再接続せず鍵の不一致を知らせる", async () => {
    const { fetchMock, recorded, connection } = setup(
      async () => new Response("{}", { status: 401 }),
    );
    connection.start(config);
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(recorded.unauthorized).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(FakeSocket.instances).toHaveLength(0);
  });

  it("ticket 取得で 404 なら、再接続せずルームが無いと知らせる", async () => {
    const { fetchMock, recorded, connection } = setup(
      async () => new Response("{}", { status: 404 }),
    );
    connection.start(config);
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(recorded.gone).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("ticket は鍵を Bearer で送って取り、接続のたびに取り直す", async () => {
    let n = 0;
    const { fetchMock, recorded, connection } = setup(async () =>
      Response.json({ ticket: `t-${(n += 1)}` }),
    );
    connection.start(config);
    await flushMicrotasks();

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toBe("http://localhost:5180/api/rooms/room-1/host/ws-ticket");
    expect(init.headers).toEqual({ Authorization: "Bearer secret-host-key" });
    const first = FakeSocket.instances[0] as FakeSocket;
    expect(first.url).toBe("ws://localhost:5180/api/rooms/room-1/host/ws?ticket=t-1");
    expect(first.url).not.toContain("secret-host-key");

    first.emit("open");
    first.emit("close", { code: 1006 });
    expect(recorded.statuses).toEqual(["connecting", "connected", "disconnected"]);
    await vi.advanceTimersByTimeAsync(1000);
    await flushMicrotasks();
    expect(FakeSocket.instances[1]?.url).toContain("ticket=t-2");
    connection.stop();
  });

  it("検証に落ちたメッセージは捨て、通ったものだけを渡す", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { recorded, connection } = setup(async () => Response.json({ ticket: "t" }));
    connection.start(config);
    await flushMicrotasks();
    const socket = FakeSocket.instances[0] as FakeSocket;
    socket.emit("open");
    socket.emit("message", { data: "not json" });
    socket.emit("message", { data: JSON.stringify({ type: "comment", comment: validComment }) });
    expect(recorded.events).toEqual([{ type: "comment", comment: validComment }]);
    connection.stop();
  });

  it("1001 で閉じられたらルームの期限切れとして知らせ、再接続しない", async () => {
    const { fetchMock, recorded, connection } = setup(async () => Response.json({ ticket: "t" }));
    connection.start(config);
    await flushMicrotasks();
    const socket = FakeSocket.instances[0] as FakeSocket;
    socket.emit("open");
    socket.emit("close", { code: 1001 });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(recorded.gone).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("1008 で閉じられたら、サーバーが拒んだことを知らせたうえで、ほかの切断と同じように再接続する", async () => {
    const { fetchMock, recorded, connection } = setup(async () => Response.json({ ticket: "t" }));
    connection.start(config);
    await flushMicrotasks();
    const socket = FakeSocket.instances[0] as FakeSocket;
    socket.emit("open");
    socket.emit("close", { code: 1008 });
    expect(recorded.policyViolations).toBe(1);
    expect(recorded.statuses.at(-1)).toBe("disconnected");
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    connection.stop();
  });

  it("1006 など、1008 以外の切断では知らせない", async () => {
    const { recorded, connection } = setup(async () => Response.json({ ticket: "t" }));
    connection.start(config);
    await flushMicrotasks();
    const socket = FakeSocket.instances[0] as FakeSocket;
    socket.emit("open");
    socket.emit("close", { code: 1006 });
    expect(recorded.policyViolations).toBe(0);
    connection.stop();
  });

  it("ack は開いている間だけ送れて、閉じていれば false を返す", async () => {
    const { connection } = setup(async () => Response.json({ ticket: "t" }));
    expect(connection.send({ type: "ack", seq: 1 })).toBe(false);
    connection.start(config);
    await flushMicrotasks();
    const socket = FakeSocket.instances[0] as FakeSocket;
    expect(connection.send({ type: "ack", seq: 1 })).toBe(false);
    socket.emit("open");
    expect(connection.send({ type: "ack", seq: 7 })).toBe(true);
    expect(socket.sent.map((s) => JSON.parse(s))).toEqual([{ type: "ack", seq: 7 }]);
    connection.stop();
  });

  describe("生存確認", () => {
    const open = async () => {
      const ctx = setup(async () => Response.json({ ticket: "t" }));
      ctx.connection.start(config);
      await flushMicrotasks();
      const socket = FakeSocket.instances[0] as FakeSocket;
      socket.emit("open");
      return { ...ctx, socket };
    };

    it("つないだあと、20 秒ごとに ping を送る", async () => {
      const { socket, connection } = await open();
      expect(socket.sent).toEqual([]);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(socket.sent).toEqual([WS_PING]);
      socket.emit("message", { data: WS_PONG });
      await vi.advanceTimersByTimeAsync(20_000);
      expect(socket.sent).toEqual([WS_PING, WS_PING]);
      connection.stop();
    });

    it("pong はイベントとして読まず、検証のエラーも記録しない", async () => {
      const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
      const { socket, recorded, connection } = await open();
      socket.emit("message", { data: WS_PONG });
      expect(recorded.events).toEqual([]);
      expect(errorLog).not.toHaveBeenCalled();
      connection.stop();
    });

    it("pong を一度受けたあと、ping に何も返らなければ 10 秒で閉じて再接続する", async () => {
      const { socket, fetchMock, recorded, connection } = await open();
      await vi.advanceTimersByTimeAsync(20_000);
      socket.emit("message", { data: WS_PONG });
      await vi.advanceTimersByTimeAsync(20_000);
      expect(socket.sent).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(9_999);
      expect(socket.closed).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(socket.closed).toBe(true);
      expect(recorded.statuses.at(-1)).toBe("disconnected");
      // close イベントが来ない (半開きの) 接続でも、1 秒後に取り直す。
      await vi.advanceTimersByTimeAsync(1000);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      connection.stop();
    });

    it("pong 以外のイベントが届いても、生きている印として数える", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { socket, connection } = await open();
      await vi.advanceTimersByTimeAsync(20_000);
      socket.emit("message", { data: WS_PONG });
      for (let i = 0; i < 3; i += 1) {
        await vi.advanceTimersByTimeAsync(20_000);
        socket.emit("message", {
          data: JSON.stringify({ type: "comment", comment: validComment }),
        });
        expect(socket.closed).toBe(false);
      }
      await vi.advanceTimersByTimeAsync(9_999);
      expect(socket.closed).toBe(false);
      connection.stop();
    });

    it("pong を一度も受けていない接続 (ping に答えない古いサーバー) は閉じない", async () => {
      const { socket, fetchMock, connection } = await open();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(socket.closed).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      connection.stop();
    });

    it("閉じたあと、stop したあと、タイマーは止まる", async () => {
      const { socket, connection } = await open();
      socket.emit("close", { code: 1006 });
      await vi.advanceTimersByTimeAsync(20_000);
      expect(socket.sent).toEqual([]);

      await vi.advanceTimersByTimeAsync(1000);
      await flushMicrotasks();
      const next = FakeSocket.instances[1] as FakeSocket;
      next.emit("open");
      connection.stop();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(next.sent).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
