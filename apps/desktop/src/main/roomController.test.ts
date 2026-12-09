import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Comment } from "@gaya/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ControlEvent, OverlayEvent } from "../shared/types";
import { RoomController } from "./roomController";
import type { RoomStore, StoredRoom } from "./roomStore";

const stored: StoredRoom = {
  room: {
    roomId: "room-0123456789abcdef",
    joinUrl: "https://x.test/r/room-0123456789abcdef",
    expiresAt: Date.now() + 3_600_000,
  },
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
  send(data: string): void {
    const text = readFileSyncSafe(FakeSocket.logFile);
    this.acks.push({
      seq: (JSON.parse(data) as { seq: number }).seq,
      linesOnDisk: text.split("\n").filter(Boolean).length,
    });
  }
  close(): void {}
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
};

let dir: string;
let control: ControlEvent[];
let overlay: OverlayEvent[];

const start = async (): Promise<FakeSocket> => {
  const store: RoomStore = {
    canPersist: async () => true,
    save: async () => {},
    load: async () => stored,
    clear: async () => {},
  };
  const controller = new RoomController({
    server: { ok: true, origin: "http://localhost:5180" },
    roomsDir: path.join(dir, "rooms"),
    store,
    emitControl: (e) => control.push(e),
    emitOverlay: (e) => overlay.push(e),
  });
  await controller.start();
  await flush();
  const socket = FakeSocket.current as FakeSocket;
  socket.emit("open");
  return socket;
};

const deliver = async (socket: FakeSocket, event: object): Promise<void> => {
  socket.emit("message", { data: JSON.stringify(event) });
  await flush();
};

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "gaya-controller-"));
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
    const socket = await start();
    await deliver(socket, { type: "snapshot", comments: [comment(1), comment(2)] });

    expect(overlay.filter((e) => e.type === "comment")).toEqual([]);
    expect(control.filter((e) => e.type === "comment")).toEqual([]);
    const lastHistory = overlay.filter((e) => e.type === "history").at(-1);
    expect(lastHistory).toEqual({ type: "history", comments: [comment(1), comment(2)] });
    expect(control.filter((e) => e.type === "history").at(-1)).toEqual(lastHistory);
  });

  it("今届いたコメントは一覧と画面の両方に出す", async () => {
    const socket = await start();
    await deliver(socket, { type: "comment", comment: comment(3) });
    expect(control).toContainEqual({ type: "comment", comment: comment(3) });
    expect(overlay).toContainEqual({ type: "comment", comment: comment(3) });
  });

  it("ack は記録を書き終えてから、保存した最大の seq で 1 回だけ送る", async () => {
    const socket = await start();
    await deliver(socket, { type: "snapshot", comments: [comment(1), comment(2), comment(5)] });
    expect(socket.acks).toEqual([{ seq: 5, linesOnDisk: 3 }]);

    await deliver(socket, { type: "comment", comment: comment(6) });
    expect(socket.acks.at(-1)).toEqual({ seq: 6, linesOnDisk: 4 });
    expect(socket.acks).toHaveLength(2);
  });

  it("同じコメントが再送されても二重に記録せず、流さず、ack だけ返す", async () => {
    const socket = await start();
    await deliver(socket, { type: "comment", comment: comment(1) });
    const flowed = overlay.filter((e) => e.type === "comment").length;

    // アプリの ack がサーバーに届かなかったとき、再接続後の snapshot に同じコメントが残る。
    await deliver(socket, { type: "snapshot", comments: [comment(1), comment(2)] });
    expect(overlay.filter((e) => e.type === "comment")).toHaveLength(flowed);
    expect(readFileSyncSafe(FakeSocket.logFile).split("\n").filter(Boolean)).toHaveLength(2);
    expect(socket.acks.at(-1)?.seq).toBe(2);
  });

  it("リアクションはオーバーレイにだけ送る", async () => {
    const socket = await start();
    await deliver(socket, { type: "reaction", counts: { clap: 2 } });
    expect(overlay).toContainEqual({ type: "reaction", counts: { clap: 2 } });
    expect(control.some((e) => JSON.stringify(e).includes("clap"))).toBe(false);
  });

  it("renderer に送るどのイベントにもホストの鍵は含まれない", async () => {
    const socket = await start();
    await deliver(socket, { type: "snapshot", comments: [comment(1)] });
    expect(JSON.stringify([...control, ...overlay])).not.toContain("secret-host-key");
  });
});
