import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  decodeBase64Url,
  seal,
  type Comment,
  type SealedBody,
  type SealedComment,
} from "@gayagaya/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ControlEvent, OverlayEvent, RoomState } from "../shared/types";
import { RoomController } from "./roomController";
import { createRoomKeys } from "./roomKeys";
import type { RoomStore, StoredRoom } from "./roomStore";

const ORIGIN = "http://localhost:5180";
const ROOM_ID = "room-0123456789abcdef";
const fixtureKeys = await createRoomKeys();
const stored: StoredRoom = {
  room: { roomId: ROOM_ID, expiresAt: Date.now() + 3_600_000, access: "nickname" },
  hostKey: "secret-host-key",
  keys: fixtureKeys.stored,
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

/** サーバーから届く形 (本文は、ホストの公開鍵あてに封をしてある)。 */
const sealed = async (seq: number, text = comment(seq).body): Promise<SealedComment> => ({
  ...comment(seq),
  body: (await seal(text, fixtureKeys.keys.publicKey, ROOM_ID)) as SealedBody,
});

/** ack を受け取った瞬間に、記録ファイルに何行あったかを控える (保存の前に ack していないことの確認)。 */
class FakeSocket {
  static current: FakeSocket | undefined;
  static logFile = "";
  readonly listeners = new Map<string, ((event: { data?: string; code?: number }) => void)[]>();
  readonly acks: { seq: number; linesOnDisk: number }[] = [];
  /** ack 以外も含め、送った文字列をそのまま控える。 */
  readonly frames: string[] = [];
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
    this.frames.push(data);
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
    await deliver(socket, { type: "snapshot", comments: [await sealed(1), await sealed(2)] });

    expect(overlay.filter((e) => e.type === "comment")).toEqual([]);
    expect(control.filter((e) => e.type === "comment")).toEqual([]);
    const lastHistory = overlay.filter((e) => e.type === "history").at(-1);
    expect(lastHistory).toEqual({ type: "history", comments: [comment(1), comment(2)] });
    expect(control.filter((e) => e.type === "history").at(-1)).toEqual(lastHistory);
  });

  it("今届いたコメントは一覧と画面の両方に出す", async () => {
    const { socket } = await start();
    await deliver(socket, { type: "comment", comment: await sealed(3) });
    expect(control).toContainEqual({ type: "comment", comment: comment(3) });
    expect(overlay).toContainEqual({ type: "comment", comment: comment(3) });
  });

  it("ack は記録を書き終えてから、保存した最大の seq で 1 回だけ送る", async () => {
    const { socket } = await start();
    await deliver(socket, {
      type: "snapshot",
      comments: [await sealed(1), await sealed(2), await sealed(5)],
    });
    expect(socket.acks).toEqual([{ seq: 5, linesOnDisk: 3 }]);

    await deliver(socket, { type: "comment", comment: await sealed(6) });
    expect(socket.acks.at(-1)).toEqual({ seq: 6, linesOnDisk: 4 });
    expect(socket.acks).toHaveLength(2);
  });

  it("同じコメントが再送されても二重に記録せず、流さず、ack だけ返す", async () => {
    const { socket } = await start();
    await deliver(socket, { type: "comment", comment: await sealed(1) });
    const flowed = overlay.filter((e) => e.type === "comment").length;

    // アプリの ack がサーバーに届かなかったとき、再接続後の snapshot に同じコメントが残る。
    await deliver(socket, { type: "snapshot", comments: [await sealed(1), await sealed(2)] });
    expect(overlay.filter((e) => e.type === "comment")).toHaveLength(flowed);
    expect(readFileSyncSafe(FakeSocket.logFile).split("\n").filter(Boolean)).toHaveLength(2);
    expect(socket.acks.at(-1)?.seq).toBe(2);
  });

  describe("クイズ", () => {
    const quizInput = {
      question: "ひみつの問題文",
      choices: ["ひみつ A", "ひみつ B", "ひみつ C", "ひみつ D"],
      correct: "C",
    } as const;
    const quizFrames = (socket: FakeSocket) =>
      socket.frames.map((frame) => JSON.parse(frame) as { type: string });

    it("つながっていないあいだは出題を始められない", async () => {
      const controller = newController(roomStore());
      await controller.start();
      const result = controller.startQuiz(quizInput);
      expect(result.ok).toBe(false);
    });

    it("出題はサーバーへ ID と制限時間だけを送り、問題文・選択肢・正解は、閉じるまでソケットに載らない", async () => {
      const { socket, controller } = await start();
      expect(controller.startQuiz(quizInput)).toEqual({ ok: true });

      const frames = quizFrames(socket);
      expect(frames.map((frame) => frame.type)).toEqual(["quiz-open"]);
      expect(socket.frames.join("")).not.toContain("ひみつ");
      expect(socket.frames.join("")).not.toContain("correct");
    });

    it("サーバーから届いた答えを採点し、閉じたときに正解の文字と正解者の順位だけを送る", async () => {
      const { socket, controller } = await start();
      controller.startQuiz(quizInput);
      const quizId = (quizFrames(socket)[0] as unknown as { quizId: string }).quizId;
      const user = { id: "u-1", name: "Aさん" };
      await deliver(socket, { type: "quiz-answer", quizId, choice: "C", user, elapsedMs: 1200 });
      await deliver(socket, {
        type: "quiz-answer",
        quizId,
        choice: "A",
        user: { id: "u-2", name: "Bさん" },
        elapsedMs: 800,
      });

      controller.closeQuizNow();

      const close = JSON.parse(socket.frames.at(-1) ?? "{}");
      expect(close).toEqual({
        type: "quiz-close",
        quizId,
        correct: "C",
        results: [{ userId: "u-1", rank: 1, streak: 1 }],
      });
      expect(socket.frames.at(-1)).not.toContain("ひみつ");
      expect(overlay.filter((e) => e.type === "quiz").at(-1)).toMatchObject({
        view: { phase: "revealed", correct: "C", winners: ["Aさん"] },
      });
    });

    it("renderer に送るイベントに、締め切り前の正解は含まれない", async () => {
      const { controller } = await start();
      controller.startQuiz(quizInput);
      expect(JSON.stringify([...control, ...overlay])).not.toContain('"correct"');
    });

    it("ルームを終えたら、出題も成績も消え、画面からも消す", async () => {
      const { controller } = await start();
      controller.startQuiz(quizInput);
      await controller.endRoom();
      expect(control.filter((e) => e.type === "quiz").at(-1)).toEqual({
        type: "quiz",
        state: { kind: "idle" },
      });
      expect(overlay.filter((e) => e.type === "quiz").at(-1)).toEqual({ type: "quiz", view: null });
    });

    it("出題の直後にホストの接続が 1008 で閉じられたら、出題を取り消して、サーバーが未対応だと操作窓に出す", async () => {
      const { controller, socket } = await start();
      controller.startQuiz(quizInput);
      socket.emit("close", { code: 1008 });
      expect(overlay.filter((e) => e.type === "quiz").at(-1)).toEqual({ type: "quiz", view: null });
      expect(control.filter((e) => e.type === "quiz-notice").at(-1)).toEqual({
        type: "quiz-notice",
        message: "This server doesn't support quizzes yet. Update the server.",
      });
    });

    it("操作窓や overlay が読み込み直したら、今のクイズの状態と画面を送り直す", async () => {
      const { controller } = await start();
      controller.startQuiz(quizInput);
      expect(controller.initialControlEvents()).toContainEqual({
        type: "quiz",
        state: expect.objectContaining({ kind: "open" }),
      });
      expect(controller.initialOverlayEvents()).toContainEqual({
        type: "quiz",
        view: expect.objectContaining({ phase: "open" }),
      });
    });
  });

  it("リアクションはオーバーレイにだけ送る", async () => {
    const { socket } = await start();
    await deliver(socket, { type: "reaction", counts: { clap: 2 } });
    expect(overlay).toContainEqual({ type: "reaction", counts: { clap: 2 } });
    expect(control.some((e) => JSON.stringify(e).includes("clap"))).toBe(false);
  });

  it("renderer に送るどのイベントにもホストの鍵は含まれない", async () => {
    const { socket } = await start();
    await deliver(socket, { type: "snapshot", comments: [await sealed(1)] });
    expect(JSON.stringify([...control, ...overlay])).not.toContain("secret-host-key");
  });

  it("記録の書き込みに失敗したら、ack を送らず、接続を止めて保存エラーにする", async () => {
    const { socket } = await start();
    // 記録の置き場所をファイルにして、追記の前の mkdir を失敗させる。
    await fs.writeFile(path.join(dir, "rooms"), "");
    vi.spyOn(console, "error").mockImplementation(() => {});

    await deliver(socket, { type: "comment", comment: await sealed(1) });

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

    await deliver(socket, { type: "comment", comment: await sealed(1) });
    await deliver(socket, { type: "comment", comment: await sealed(2) });

    expect(readFileSyncSafe(FakeSocket.logFile).split("\n").filter(Boolean)).toHaveLength(2);
    expect(socket.acks.at(-1)?.seq).toBe(2);
    expect(overlay).toContainEqual({ type: "comment", comment: comment(2) });
    expect(lastState()?.kind).not.toBe("error");
  });

  it("ack が届く前に手元で消したコメントは、再接続の snapshot で戻らず、ack だけ返す", async () => {
    const { socket, controller } = await start();
    await deliver(socket, { type: "comment", comment: await sealed(1) });
    await controller.deleteComment("c-1");

    await deliver(socket, { type: "snapshot", comments: [await sealed(1), await sealed(2)] });

    const ids = (): string[] => readFileSyncSafe(FakeSocket.logFile).split("\n").filter(Boolean);
    expect(ids()).toHaveLength(1);
    expect(overlay.filter((e) => e.type === "history").at(-1)).toEqual({
      type: "history",
      comments: [comment(2)],
    });
    expect(socket.acks.at(-1)?.seq).toBe(2);
  });

  describe("封をしたコメント", () => {
    const logged = (): string[] => readFileSyncSafe(FakeSocket.logFile).split("\n").filter(Boolean);

    it("開けないコメント (別の鍵で封をした、書き換えられた、平文) は捨てるが、ack には数え、前後のコメントは通す", async () => {
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      const { socket } = await start();
      const stranger = await createRoomKeys();
      const foreign = {
        ...comment(2),
        body: (await seal("よそ宛て", stranger.keys.publicKey, ROOM_ID)) as SealedBody,
      };
      const good = await sealed(1);
      const tampered = {
        ...(await sealed(3)),
        body: `${(await sealed(3)).body.slice(0, -2)}AA` as SealedBody,
      };
      // 平文を投げ込まれても、形が base64url なら受信の検証は通る。開けない点で、別の鍵と同じ扱いになる。
      const plain = { ...comment(4), body: "hello".repeat(30) as SealedBody };

      await deliver(socket, {
        type: "snapshot",
        comments: [good, foreign, tampered, plain, await sealed(5)],
      });

      expect(logged().map((line) => JSON.parse(line).id)).toEqual(["c-1", "c-5"]);
      expect(socket.acks).toEqual([{ seq: 5, linesOnDisk: 2 }]);
      // 記録に出すのは、どのコメントかだけ。本文も鍵も出さない。
      expect(errors.mock.calls.flat().join("\n")).not.toMatch(/よそ宛て|hellohello/);
    });

    it("開けても本文の検証に通らないコメント (改行入り) は捨てるが、ack には数える", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { socket } = await start();
      await deliver(socket, { type: "comment", comment: await sealed(1, "a\nb") });
      expect(logged()).toEqual([]);
      expect(overlay.filter((e) => e.type === "comment")).toEqual([]);
      expect(socket.acks.at(-1)?.seq).toBe(1);
    });

    it("開いたコメントは、前後の空白を取り除いた平文で記録し、画面に出す", async () => {
      const { socket } = await start();
      await deliver(socket, { type: "comment", comment: await sealed(1, "  やあ  ") });
      expect(overlay).toContainEqual({
        type: "comment",
        comment: { ...comment(1), body: "やあ" },
      });
      expect(readFileSyncSafe(FakeSocket.logFile)).not.toContain(
        (await sealed(1)).body.slice(0, 20),
      );
    });

    it("2,000 件の snapshot も、届いた順に記録し、全部を保存してから最大の seq で 1 回だけ ack する", async () => {
      const { socket } = await start();
      const comments = await Promise.all(Array.from({ length: 2000 }, (_, i) => sealed(i + 1)));
      await deliver(socket, { type: "snapshot", comments });
      await vi.waitFor(() => expect(socket.acks).toHaveLength(1), { timeout: 20_000 });
      expect(socket.acks).toEqual([{ seq: 2000, linesOnDisk: 2000 }]);
      expect(logged().map((line) => JSON.parse(line).seq)).toEqual(
        Array.from({ length: 2000 }, (_, i) => i + 1),
      );
    }, 30_000);

    it("snapshot の直後に届いたコメントも、snapshot の全件を処理したあとに記録・ack する", async () => {
      const { socket } = await start();
      const comments = await Promise.all(Array.from({ length: 200 }, (_, i) => sealed(i + 1)));
      socket.emit("message", { data: JSON.stringify({ type: "snapshot", comments }) });
      socket.emit("message", {
        data: JSON.stringify({ type: "comment", comment: await sealed(201) }),
      });
      await vi.waitFor(() => expect(socket.acks).toHaveLength(2), { timeout: 20_000 });
      expect(socket.acks).toEqual([
        { seq: 200, linesOnDisk: 200 },
        { seq: 201, linesOnDisk: 201 },
      ]);
    }, 30_000);

    it("ルームを作ったとき、送った公開鍵あての封だけを開ける。秘密鍵は保存にだけ渡り、画面にも記録にも出ない", async () => {
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      const warns = vi.spyOn(console, "warn").mockImplementation(() => {});
      const roomId = "created-room-0123456789";
      let sentBody: { publicKey: string } | undefined;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: URL, init?: RequestInit) => {
          if (url.pathname !== "/api/rooms") return Response.json({ ticket: "t" });
          sentBody = JSON.parse(String(init?.body));
          return Response.json(
            { roomId, hostKey: "k", joinUrl: "", expiresAt: Date.now() + 3_600_000 },
            { status: 201 },
          );
        }),
      );
      const save = vi.fn(async () => {});
      const controller = newController(roomStore({ load: async () => null, save }));
      await controller.start();
      await controller.createRoom();
      FakeSocket.logFile = path.join(dir, "rooms", `${roomId}.ndjson`);
      const socket = await openSocket();

      const publicKey = decodeBase64Url(sentBody?.publicKey ?? "");
      if (publicKey === null) throw new Error("公開鍵が送られなかった");
      const body = (await seal("作ったばかりのルーム", publicKey, roomId)) as SealedBody;
      await deliver(socket, { type: "comment", comment: { ...comment(1), body } });

      expect(overlay).toContainEqual({
        type: "comment",
        comment: { ...comment(1), body: "作ったばかりのルーム" },
      });
      const savedKeys = (save.mock.calls[0] as unknown as [StoredRoom])[0].keys;
      expect(savedKeys.publicKey).toBe(sentBody?.publicKey);
      expect(savedKeys.privateKey.length).toBeGreaterThan(0);
      const everythingElse = JSON.stringify([
        control,
        overlay,
        errors.mock.calls,
        warns.mock.calls,
        readFileSyncSafe(FakeSocket.logFile),
        controller.exportSource(),
      ]);
      expect(everythingElse).not.toContain(savedKeys.privateKey);
    });

    it("保存した鍵が壊れていたら、接続せずに読み込みの失敗にする", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const broken: StoredRoom = { ...stored, keys: { ...stored.keys, privateKey: "AAAA" } };
      const controller = newController(roomStore({ load: async () => broken }));
      await controller.start();
      expect(lastState()).toMatchObject({ kind: "error", reason: "storage" });
      expect(FakeSocket.current).toBeUndefined();
    });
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
      expect(JSON.parse(String(request?.init?.body))).toEqual({
        access: "nickname",
        publicKey: expect.any(String),
      });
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
        publicKey: expect.any(String),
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
