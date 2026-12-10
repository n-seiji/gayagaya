import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Comment } from "@gayagaya/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ControlEvent, OverlayEvent, RoomState } from "../shared/types";
import { RoomController } from "./roomController";
import type { RoomStore, StoredRoom } from "./roomStore";

const ORIGIN = "http://localhost:5180";
const stored: StoredRoom = {
  room: { roomId: "room-0123456789abcdef", expiresAt: Date.now() + 3_600_000, access: "nickname" },
  hostKey: "secret-host-key",
};

const comment = (seq: number): Comment => ({
  id: `c-${seq}`,
  body: `コメント ${seq}`,
  direction: "rtl",
  superchatAmount: null,
  flowSpeed: "normal",
  seq,
  createdAt: seq,
  user: { id: "u-1", name: "Aさん" },
});

/** ack を受け取った瞬間に、記録ファイルに何行あったかを控える (保存の前に ack していないことの確認)。 */
class FakeSocket {
  static current: FakeSocket | undefined;
  static logFile = "";
  readonly listeners = new Map<string, ((event: { data?: string; code?: number }) => void)[]>();
  readonly acks: { seq: number; linesOnDisk: number }[] = [];
  readyState = 1;
  constructor(readonly url: string) {
    FakeSocket.current = this;
  }
  addEventListener(
    type: string,
    listener: (event: { data?: string; code?: number }) => void,
  ): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  emit(type: string, event: { data?: string; code?: number } = {}): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  closed = false;
  send(data: string): void {
    const text = readFileSyncSafe(FakeSocket.logFile);
    this.acks.push({
      seq: (JSON.parse(data) as { seq: number }).seq,
      linesOnDisk: text.split("\n").filter(Boolean).length,
    });
  }
  close(): void {
    this.closed = true;
  }
}

const readFileSyncSafe = (file: string): string => {
  try {
    return fsSync.readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

const flush = async (): Promise<void> => {
  for (let i = 0; i < 50; i += 1) await new Promise((r) => setImmediate(r));
  // ファイルの読み書きはスレッドプールで進むので、setImmediate を回すだけでは終わりを待てない。
  await new Promise((r) => setTimeout(r, 20));
};

let dir: string;
let control: ControlEvent[];
let overlay: OverlayEvent[];

const roomStore = (overrides: Partial<RoomStore> = {}): RoomStore => ({
  canPersist: async () => true,
  save: async () => {},
  load: async () => stored,
  clear: async () => {},
  ...overrides,
});

const newController = (
  store: RoomStore,
  emitOverlay: (event: OverlayEvent) => void = (e) => overlay.push(e),
): RoomController =>
  new RoomController({
    server: { ok: true, origin: ORIGIN },
    roomsDir: path.join(dir, "rooms"),
    store,
    emitControl: (e) => control.push(e),
    emitOverlay,
  });

const openSocket = async (): Promise<FakeSocket> => {
  await flush();
  const socket = FakeSocket.current as FakeSocket;
  socket.emit("open");
  return socket;
};

const start = async (
  emitOverlay?: (event: OverlayEvent) => void,
): Promise<{ socket: FakeSocket; controller: RoomController }> => {
  const controller = newController(roomStore(), emitOverlay);
  await controller.start();
  return { socket: await openSocket(), controller };
};

const lastState = (): RoomState | undefined =>
  control.filter((e) => e.type === "state").at(-1)?.state;

const deliver = async (socket: FakeSocket, event: object): Promise<void> => {
  socket.emit("message", { data: JSON.stringify(event) });
  await flush();
};

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "gayagaya-controller-"));
  FakeSocket.current = undefined;
  FakeSocket.logFile = path.join(dir, "rooms", `${stored.room.roomId}.ndjson`);
  control = [];
  overlay = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ ticket: "t" })),
  );
  vi.stubGlobal("WebSocket", FakeSocket);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("RoomController", () => {
  it("接続していなかった間のバックログ (snapshot) は記録して一覧に出すが、画面には流さない", async () => {
    const { socket } = await start();
    await deliver(socket, { type: "snapshot", comments: [comment(1), comment(2)] });

    expect(overlay.filter((e) => e.type === "comment")).toEqual([]);
    expect(control.filter((e) => e.type === "comment")).toEqual([]);
    const lastHistory = overlay.filter((e) => e.type === "history").at(-1);
    expect(lastHistory).toEqual({ type: "history", comments: [comment(1), comment(2)] });
    expect(control.filter((e) => e.type === "history").at(-1)).toEqual(lastHistory);
  });

  it("今届いたコメントは一覧と画面の両方に出す", async () => {
    const { socket } = await start();
    await deliver(socket, { type: "comment", comment: comment(3) });
    expect(control).toContainEqual({ type: "comment", comment: comment(3) });
    expect(overlay).toContainEqual({ type: "comment", comment: comment(3) });
  });

  it("ack は記録を書き終えてから、保存した最大の seq で 1 回だけ送る", async () => {
    const { socket } = await start();
    await deliver(socket, { type: "snapshot", comments: [comment(1), comment(2), comment(5)] });
    expect(socket.acks).toEqual([{ seq: 5, linesOnDisk: 3 }]);

    await deliver(socket, { type: "comment", comment: comment(6) });
    expect(socket.acks.at(-1)).toEqual({ seq: 6, linesOnDisk: 4 });
    expect(socket.acks).toHaveLength(2);
  });

  it("同じコメントが再送されても二重に記録せず、流さず、ack だけ返す", async () => {
    const { socket } = await start();
    await deliver(socket, { type: "comment", comment: comment(1) });
    const flowed = overlay.filter((e) => e.type === "comment").length;

    // アプリの ack がサーバーに届かなかったとき、再接続後の snapshot に同じコメントが残る。
    await deliver(socket, { type: "snapshot", comments: [comment(1), comment(2)] });
    expect(overlay.filter((e) => e.type === "comment")).toHaveLength(flowed);
    expect(readFileSyncSafe(FakeSocket.logFile).split("\n").filter(Boolean)).toHaveLength(2);
    expect(socket.acks.at(-1)?.seq).toBe(2);
  });

  it("リアクションはオーバーレイにだけ送る", async () => {
    const { socket } = await start();
    await deliver(socket, { type: "reaction", counts: { clap: 2 } });
    expect(overlay).toContainEqual({ type: "reaction", counts: { clap: 2 } });
    expect(control.some((e) => JSON.stringify(e).includes("clap"))).toBe(false);
  });

  it("renderer に送るどのイベントにもホストの鍵は含まれない", async () => {
    const { socket } = await start();
    await deliver(socket, { type: "snapshot", comments: [comment(1)] });
    expect(JSON.stringify([...control, ...overlay])).not.toContain("secret-host-key");
  });

  it("記録の書き込みに失敗したら、ack を送らず、接続を止めて保存エラーにする", async () => {
    const { socket } = await start();
    // 記録の置き場所をファイルにして、追記の前の mkdir を失敗させる。
    await fs.writeFile(path.join(dir, "rooms"), "");
    vi.spyOn(console, "error").mockImplementation(() => {});

    await deliver(socket, { type: "comment", comment: comment(1) });

    expect(socket.acks).toEqual([]);
    expect(socket.closed).toBe(true);
    expect(lastState()).toMatchObject({ kind: "error", reason: "storage" });
    expect(overlay.filter((e) => e.type === "comment")).toEqual([]);
  });

  it("1 件の処理が例外で失敗しても、次のコメントは保存して ack する", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let failures = 1;
    const { socket } = await start((event) => {
      if (event.type === "comment" && failures-- > 0) throw new Error("frame was destroyed");
      overlay.push(event);
    });

    await deliver(socket, { type: "comment", comment: comment(1) });
    await deliver(socket, { type: "comment", comment: comment(2) });

    expect(readFileSyncSafe(FakeSocket.logFile).split("\n").filter(Boolean)).toHaveLength(2);
    expect(socket.acks.at(-1)?.seq).toBe(2);
    expect(overlay).toContainEqual({ type: "comment", comment: comment(2) });
    expect(lastState()?.kind).not.toBe("error");
  });

  it("ack が届く前に手元で消したコメントは、再接続の snapshot で戻らず、ack だけ返す", async () => {
    const { socket, controller } = await start();
    await deliver(socket, { type: "comment", comment: comment(1) });
    await controller.deleteComment("c-1");

    await deliver(socket, { type: "snapshot", comments: [comment(1), comment(2)] });

    const ids = (): string[] => readFileSyncSafe(FakeSocket.logFile).split("\n").filter(Boolean);
    expect(ids()).toHaveLength(1);
    expect(overlay.filter((e) => e.type === "history").at(-1)).toEqual({
      type: "history",
      comments: [comment(2)],
    });
    expect(socket.acks.at(-1)?.seq).toBe(2);
  });

  it("参加用 URL は保存されたものやサーバーの返した文字列ではなく、接続先と roomId から作る", async () => {
    const { controller } = await start();
    expect(controller.joinUrl()).toBe(`${ORIGIN}/r/${stored.room.roomId}`);
  });

  it("ルームの作成が上限で断られたら、サーバーの文を操作窓に出す", async () => {
    const message = "You can create up to 3 rooms per 24 hours.";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: message }, { status: 429 })),
    );
    const controller = newController(roomStore({ load: async () => null }));
    await controller.start();
    await controller.createRoom();

    expect(lastState()).toEqual({ kind: "error", reason: "create", message, room: null });
  });

  it("ルームを作ったとき、サーバーが返した joinUrl は使わず保存もしない", async () => {
    const roomId = "created-room-0123456789";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL) =>
        url.pathname === "/api/rooms"
          ? Response.json(
              {
                roomId,
                hostKey: "k",
                joinUrl: "https://evil.example/phish",
                expiresAt: Date.now() + 3_600_000,
              },
              { status: 201 },
            )
          : Response.json({ ticket: "t" }),
      ),
    );
    const save = vi.fn(async () => {});
    const controller = newController(roomStore({ load: async () => null, save }));
    await controller.start();
    await controller.createRoom();

    expect(controller.joinUrl()).toBe(`${ORIGIN}/r/${roomId}`);
    expect(JSON.stringify(save.mock.calls)).not.toContain("evil.example");
    expect(JSON.stringify(control)).not.toContain("evil.example");
  });
  describe("参加方法の指定", () => {
    const roomId = "created-room-0123456789";
    const created = () =>
      Response.json(
        {
          roomId,
          hostKey: "k",
          joinUrl: `${ORIGIN}/r/${roomId}`,
          expiresAt: Date.now() + 3_600_000,
        },
        { status: 201 },
      );
    /** `/api/rooms` に届いた要求を控えるスタブ。 */
    const stubServer = (reply: () => Response = created) => {
      const requests: { url: string; init: RequestInit | undefined }[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: URL, init?: RequestInit) => {
          requests.push({ url: url.pathname, init });
          return url.pathname === "/api/rooms" ? reply() : Response.json({ ticket: "t" });
        }),
      );
      return requests;
    };
    const roomRequest = (requests: { url: string; init: RequestInit | undefined }[]) =>
      requests.find((request) => request.url === "/api/rooms");

    it("指定が無ければ、ニックネームのルームを JSON の本文で頼む", async () => {
      const requests = stubServer();
      const controller = newController(roomStore({ load: async () => null }));
      await controller.start();
      await controller.createRoom();
      const request = roomRequest(requests);
      expect(JSON.parse(String(request?.init?.body))).toEqual({ access: "nickname" });
      expect(new Headers(request?.init?.headers).get("Content-Type")).toBe("application/json");
      expect(lastState()).toMatchObject({ kind: "connecting", room: { access: "nickname" } });
    });

    it("Google ログインと許可ドメインを頼み、ルームの参加方法を保存して操作窓に見せる", async () => {
      const requests = stubServer();
      const save = vi.fn(async () => {});
      const controller = newController(roomStore({ load: async () => null, save }));
      await controller.start();
      await controller.createRoom({ access: "google", allowedDomains: ["example.com"] });
      expect(JSON.parse(String(roomRequest(requests)?.init?.body))).toEqual({
        access: "google",
        allowedDomains: ["example.com"],
      });
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ room: expect.objectContaining({ access: "google" }) }),
      );
      expect(lastState()).toMatchObject({ kind: "connecting", room: { access: "google" } });
      expect(JSON.stringify(control)).not.toContain('"hostKey"');
    });

    it("サーバーが 400 で断ったら、その文を操作窓に出す", async () => {
      const message = "Google sign-in isn't set up on this server.";
      stubServer(() => Response.json({ error: message }, { status: 400 }));
      const controller = newController(roomStore({ load: async () => null }));
      await controller.start();
      await controller.createRoom({ access: "google" });
      expect(lastState()).toEqual({ kind: "error", reason: "create", message, room: null });
    });

    it("操作窓から来た指定が正しくなければ、サーバーに頼まずその文を出す", async () => {
      const requests = stubServer();
      const controller = newController(roomStore({ load: async () => null }));
      await controller.start();
      await controller.createRoom({ access: "google", allowedDomains: ["not a domain"] });
      expect(roomRequest(requests)).toBeUndefined();
      expect(lastState()).toEqual({
        kind: "error",
        reason: "create",
        message: "Use domains like example.com.",
        room: null,
      });
    });
  });

  describe("サーバーの設定", () => {
    const config = (reply: () => Promise<Response>) => {
      vi.stubGlobal("fetch", vi.fn(reply));
      return newController(roomStore({ load: async () => null }));
    };

    it("Google ログインを使えるかを、サーバーから読む", async () => {
      const controller = config(async () => Response.json({ googleSignIn: true }));
      expect(await controller.serverConfig()).toEqual({ googleSignIn: true });
    });

    it.each([
      ["通信に失敗した", async () => Promise.reject(new Error("offline"))],
      ["HTTP エラー", async () => new Response("", { status: 500 })],
      ["想定外の形", async () => Response.json({ googleSignIn: "yes" })],
    ])("%s ときは、分からない (null) を返す", async (_label, reply) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      expect(await config(reply).serverConfig()).toBeNull();
    });
  });
});
