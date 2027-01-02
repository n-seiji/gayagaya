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
import { openCommentLog, type CommentLog } from "./commentLog";
import { RoomController } from "./roomController";
import { createRoomKeys } from "./roomKeys";
import type { RoomStore, StoredRoom } from "./roomStore";
import type { QuizListStore } from "./quizListStore";
import { mainDictionaries, type MainTexts } from "./texts";

// 記録を開く・追記する瞬間を、テストから止めたり失敗させたりするために、実物を包む。
vi.mock("./commentLog", async (importActual) => {
  const actual = await importActual<typeof import("./commentLog")>();
  return { ...actual, openCommentLog: vi.fn(actual.openCommentLog) };
});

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
  textSize: "medium",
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
/** テストが作った controller。終わったら止める (止めないと、切れた接続の再接続が後のテストの最中に走り、FakeSocket.current を奪う)。 */
let controllers: RoomController[] = [];

const roomStore = (overrides: Partial<RoomStore> = {}): RoomStore => ({
  canPersist: async () => true,
  save: async () => {},
  load: async () => stored,
  clear: async () => {},
  ...overrides,
});

const memoryQuizStore = (): QuizListStore => {
  let list: Awaited<ReturnType<QuizListStore["load"]>> = [];
  return { load: async () => list, save: async (next) => void (list = next) };
};

const newController = (
  store: RoomStore,
  emitOverlay: (event: OverlayEvent) => void = (e) => overlay.push(e),
  quizStore: QuizListStore = memoryQuizStore(),
  texts: MainTexts = mainDictionaries.en,
): RoomController => {
  const controller = new RoomController({
    server: { ok: true, origin: ORIGIN },
    roomsDir: path.join(dir, "rooms"),
    store,
    quizStore,
    texts,
    emitControl: (e) => control.push(e),
    emitOverlay,
  });
  controllers.push(controller);
  return controller;
};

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

const startWith = async (
  store: RoomStore,
): Promise<{ socket: FakeSocket; controller: RoomController }> => {
  const controller = newController(store);
  await controller.start();
  return { socket: await openSocket(), controller };
};

const lastState = (): RoomState | undefined =>
  control.filter((e) => e.type === "state").at(-1)?.state;

const deliver = async (socket: FakeSocket, event: object): Promise<void> => {
  socket.emit("message", { data: JSON.stringify(event) });
  await flush();
};

const openFrames = (socket: FakeSocket) =>
  socket.frames
    .map((frame) => JSON.parse(frame) as { type: string; quizId?: string })
    .filter((frame) => frame.type === "quiz-open");

/**
 * 用意した問題を出す。サーバーへ `quiz-open` を送ったら、その出題へ返事 (既定は受理) を届ける。
 * 返事が届くまで出題は始まらないので、結果は返事のあとに解決する。
 */
const openQuiz = async (
  controller: RoomController,
  id: string,
  accepted = true,
): ReturnType<RoomController["startPreparedQuiz"]> => {
  const socket = FakeSocket.current;
  const before = socket ? openFrames(socket).length : 0;
  const result = controller.startPreparedQuiz(id);
  const sent = socket ? openFrames(socket) : [];
  if (socket && sent.length > before) {
    await deliver(socket, { type: "quiz-open-result", quizId: sent.at(-1)?.quizId, accepted });
  }
  return result;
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
  for (const controller of controllers) controller.stop();
  controllers = [];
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
    // 操作窓向けだけが、記録を開けているか (書き出せるか) を持つ。
    expect(control.filter((e) => e.type === "history").at(-1)).toEqual({
      ...lastHistory,
      exportable: true,
    });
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
    /** 問題を用意して、その場で出す。 */
    const startQuiz = async (controller: RoomController) => {
      await controller.saveQuiz(quizInput);
      const list = control.filter((e) => e.type === "quiz-list").at(-1);
      const id = list?.type === "quiz-list" ? list.quizzes.at(-1)?.id : undefined;
      return openQuiz(controller, id ?? "");
    };
    const quizFrames = (socket: FakeSocket) =>
      socket.frames.map((frame) => JSON.parse(frame) as { type: string });

    it("参加者の人数 (participants) を、出題中のオーバーレイの「まだ答えていない人」へ渡す", async () => {
      const { socket, controller } = await start();
      await deliver(socket, { type: "participants", count: 6 });
      await startQuiz(controller);
      expect(overlay.filter((e) => e.type === "quiz").at(-1)).toMatchObject({
        view: { phase: "open", notAnswered: 6 },
      });
      await deliver(socket, { type: "participants", count: 8 });
      expect(overlay.filter((e) => e.type === "quiz").at(-1)).toMatchObject({
        view: { notAnswered: 8 },
      });
    });

    it("つながっていないあいだは出題を始められない", async () => {
      const controller = newController(roomStore());
      await controller.start();
      const result = await startQuiz(controller);
      expect(result.ok).toBe(false);
    });

    it("出題はサーバーへ ID と制限時間だけを送り、問題文・選択肢・正解は、閉じるまでソケットに載らない", async () => {
      const { socket, controller } = await start();
      expect(await startQuiz(controller)).toEqual({ ok: true });

      const frames = quizFrames(socket);
      expect(frames.map((frame) => frame.type)).toEqual(["quiz-open"]);
      expect(socket.frames.join("")).not.toContain("ひみつ");
      expect(socket.frames.join("")).not.toContain("correct");
    });

    it("サーバーから届いた答えを採点し、閉じたときに正解の文字と正解者の順位だけを送る", async () => {
      const { socket, controller } = await start();
      await startQuiz(controller);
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

    it("オーバーレイ (会場に映る窓) と、用意した問題の一覧以外の操作窓のイベントに、締め切り前の正解は含まれない", async () => {
      const { controller } = await start();
      await startQuiz(controller);
      expect(
        JSON.stringify([...control.filter((e) => e.type !== "quiz-list"), ...overlay]),
      ).not.toContain('"correct"');
    });

    it("ルームを終えたら、出題も成績も消え、画面からも消す", async () => {
      const { controller } = await start();
      await startQuiz(controller);
      await controller.endRoom();
      expect(control.filter((e) => e.type === "quiz").at(-1)).toEqual({
        type: "quiz",
        state: { kind: "idle" },
      });
      expect(overlay.filter((e) => e.type === "quiz").at(-1)).toEqual({ type: "quiz", view: null });
    });

    it("出題が開いたあとの 1008 は、ほかの切断と同じ扱い: 出題は取り消さず、未対応の知らせも出さない", async () => {
      const { controller, socket } = await start();
      await startQuiz(controller);
      socket.emit("close", { code: 1008 });
      expect(overlay.filter((e) => e.type === "quiz").at(-1)).toMatchObject({
        view: { phase: "open" },
      });
      expect(control.filter((e) => e.type === "quiz-notice").at(-1)).toEqual({
        type: "quiz-notice",
        message: null,
      });
    });

    it("操作窓や overlay が読み込み直したら、今のクイズの状態と画面を送り直す", async () => {
      const { controller } = await start();
      await startQuiz(controller);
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

  describe("用意した問題", () => {
    const prepared = {
      question: "ひみつの問題文",
      choices: ["ひみつ A", "ひみつ B", "ひみつ C", "ひみつ D"],
      correct: "C",
    } as const;
    const lastList = () => {
      const last = control.filter((e) => e.type === "quiz-list").at(-1);
      if (last?.type !== "quiz-list") throw new Error("quiz-list が出ていない");
      return last;
    };
    const addTwo = async (controller: RoomController): Promise<string[]> => {
      await controller.saveQuiz(prepared);
      await controller.saveQuiz({ ...prepared, question: "二問目" });
      return lastList().quizzes.map((q) => q.id);
    };

    it("出題できたら、その問題を「出した」に入れる。出した問題の中身ではなく、サーバーへは通信用の新しい ID だけが行く", async () => {
      const { controller, socket } = await start();
      const [first] = await addTwo(controller);

      expect(await openQuiz(controller, first as string)).toEqual({ ok: true });

      expect(lastList().askedIds).toEqual([first]);
      expect(socket.frames.join("")).not.toContain("ひみつ");
      expect(socket.frames.join("")).not.toContain(first as string);
    });

    it("同じ問題を 2 回出すと、通信用の出題 ID は毎回別になる (答えが混ざらない)", async () => {
      const { controller, socket } = await start();
      const [first] = await addTwo(controller);
      await openQuiz(controller, first as string);
      controller.closeQuizNow();
      await openQuiz(controller, first as string);

      const opens = socket.frames
        .map((frame) => JSON.parse(frame) as { type: string; quizId: string })
        .filter((frame) => frame.type === "quiz-open");
      expect(opens).toHaveLength(2);
      expect(opens[0]?.quizId).not.toBe(opens[1]?.quizId);
    });

    it("出題に失敗したら (つながっていない・出題中)、「出した」に入れない", async () => {
      const offline = newController(roomStore());
      await offline.start();
      const [id] = await addTwo(offline);
      expect((await openQuiz(offline, id as string)).ok).toBe(false);
      expect(lastList().askedIds).toEqual([]);

      const { controller } = await start();
      const [first, second] = await addTwo(controller);
      await openQuiz(controller, first as string);
      expect((await openQuiz(controller, second as string)).ok).toBe(false);
      expect(lastList().askedIds).toEqual([first]);
    });

    it("サーバーが早すぎると断った出題は、「出した」に入れない。受理されるまでも入れない", async () => {
      const { controller, socket } = await start();
      const [first, second] = await addTwo(controller);
      await openQuiz(controller, first as string);
      controller.closeQuizNow();

      const pending = controller.startPreparedQuiz(second as string);
      await flush();
      expect(lastList().askedIds).toEqual([first]);
      const quizId = openFrames(socket).at(-1)?.quizId;
      await deliver(socket, { type: "quiz-open-result", quizId, accepted: false });

      expect((await pending).ok).toBe(false);
      expect(lastList().askedIds).toEqual([first]);
      expect(openFrames(socket)).toHaveLength(2);
    });

    it("受理を待つあいだに接続が切れたら、失敗にして「出した」に入れず、画面も出さない", async () => {
      const { controller, socket } = await start();
      const [first] = await addTwo(controller);
      const pending = controller.startPreparedQuiz(first as string);
      await flush();
      socket.emit("close", { code: 1006 });

      expect((await pending).ok).toBe(false);
      expect(lastList().askedIds).toEqual([]);
      expect(overlay.filter((e) => e.type === "quiz")).toEqual([]);
    });

    it("受理を待っている問題への保存と削除は断る。ほかの問題は変えられ、受理のあとは変えられる", async () => {
      const { controller, socket } = await start();
      const [first, second] = await addTwo(controller);
      const pending = controller.startPreparedQuiz(first as string);
      await flush();
      const edited = { ...prepared, id: first, question: "書き換え" };

      const saved = await controller.saveQuiz(edited);
      expect(saved.ok).toBe(false);
      await expect(controller.deleteQuiz(first as string)).rejects.toThrow();
      expect(lastList().quizzes.find((q) => q.id === first)?.question).toBe(prepared.question);

      expect((await controller.saveQuiz({ ...prepared, id: second, question: "別" })).ok).toBe(
        true,
      );
      await controller.deleteQuiz(second as string);
      expect(lastList().quizzes).toHaveLength(1);

      await deliver(socket, {
        type: "quiz-open-result",
        quizId: openFrames(socket).at(-1)?.quizId,
        accepted: true,
      });
      await pending;
      expect((await controller.saveQuiz(edited)).ok).toBe(true);
    });

    it("無い ID の出題は断る", async () => {
      const { controller } = await start();
      expect((await controller.startPreparedQuiz("nope")).ok).toBe(false);
    });

    it("再接続しても「出した」は残る", async () => {
      const { controller, socket } = await start();
      const [first] = await addTwo(controller);
      await openQuiz(controller, first as string);
      controller.closeQuizNow();

      socket.emit("close", { code: 1006 });
      expect(lastList().askedIds).toEqual([first]);
    });

    it("ルームを終えたら「出した」は消えるが、用意した問題は残る", async () => {
      const { controller } = await start();
      const [first] = await addTwo(controller);
      await openQuiz(controller, first as string);
      await controller.endRoom();

      expect(lastList().askedIds).toEqual([]);
      expect(lastList().quizzes).toHaveLength(2);
    });

    it("サーバーがルームを閉じたら (期限切れ)、「出した」は消える", async () => {
      const { controller, socket } = await start();
      const [first] = await addTwo(controller);
      await openQuiz(controller, first as string);

      socket.emit("close", { code: 1001 });

      expect(lastState()?.kind).toBe("expired");
      expect(lastList().askedIds).toEqual([]);
    });

    it("操作窓が読み込み直したら、一覧と出した問題を送り直す。問題の中身は renderer へ送ってよいが、サーバーへは行かない", async () => {
      const { controller } = await start();
      const [first] = await addTwo(controller);
      await openQuiz(controller, first as string);
      const initial = controller.initialControlEvents().find((e) => e.type === "quiz-list");
      expect(initial).toMatchObject({ askedIds: [first] });
    });

    it("保存ファイルが壊れていたら、起動後に読み込み直した操作窓へ理由を出し、一覧は空のまま", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { UserFacingError } = await import("./userFacingError");
      const controller = newController(roomStore(), undefined, {
        load: async () => {
          throw new UserFacingError("The saved quiz list is damaged.");
        },
        save: async () => {},
      });
      await controller.start();
      expect(controller.initialControlEvents()).toContainEqual({
        type: "quiz-notice",
        message: "The saved quiz list is damaged.",
      });
      expect(lastList().quizzes).toEqual([]);
    });
  });

  describe("前のルームの表示", () => {
    it("ルームを終えたら、オーバーレイに前のルームの表示を片付けさせる", async () => {
      const { controller } = await start();
      overlay = [];
      await controller.endRoom();
      expect(overlay.filter((e) => e.type === "room-left")).toHaveLength(1);
    });

    it("新しいルームに付け替えたら、そのルームの履歴を送る前に片付けさせる", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: URL) =>
          url.pathname === "/api/rooms"
            ? Response.json(
                {
                  roomId: "created-room-0123456789",
                  hostKey: "k",
                  joinUrl: "",
                  expiresAt: Date.now() + 3_600_000,
                },
                { status: 201 },
              )
            : Response.json({ ticket: "t" }),
        ),
      );
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const controller = newController(roomStore({ load: async () => null }));
      await controller.start();
      overlay = [];
      await controller.createRoom();
      const types = overlay.map((e) => e.type);
      expect(types.indexOf("room-left")).toBeGreaterThanOrEqual(0);
      expect(types.indexOf("room-left")).toBeLessThan(types.indexOf("history"));
    });

    it("コメントの削除や再接続の snapshot では片付けさせない", async () => {
      const { socket, controller } = await start();
      overlay = [];
      await deliver(socket, { type: "snapshot", comments: [await sealed(1)] });
      await controller.deleteComment("c-1");
      expect(overlay.filter((e) => e.type === "history").length).toBeGreaterThan(0);
      expect(overlay.filter((e) => e.type === "room-left")).toEqual([]);
    });
  });

  it("ルームの作成中にもう一度頼まれても、2 つ目は作らない", async () => {
    const created: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL) => {
        if (url.pathname !== "/api/rooms") return Response.json({ ticket: "t" });
        created.push(url.pathname);
        return Response.json(
          {
            roomId: "created-room-0123456789",
            hostKey: "k",
            joinUrl: "",
            expiresAt: Date.now() + 3_600_000,
          },
          { status: 201 },
        );
      }),
    );
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const controller = newController(roomStore({ load: async () => null }));
    await controller.start();
    await Promise.all([controller.createRoom(), controller.createRoom()]);
    expect(created).toHaveLength(1);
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

  it("金額ランキングは、削除したコメントを除いた記録から合計を出す", async () => {
    const tip = async (
      seq: number,
      userId: string,
      amount: 500 | 1000,
    ): Promise<SealedComment> => ({
      ...(await sealed(seq)),
      superchatAmount: amount,
      user: { id: userId, name: `${userId}さん` },
    });
    const { socket, controller } = await start();
    await deliver(socket, { type: "comment", comment: await tip(1, "a", 1000) });
    await deliver(socket, { type: "comment", comment: await tip(2, "b", 500) });
    await controller.deleteComment("c-1");

    controller.showSuperchatRanking();

    const view = overlay.filter((e) => e.type === "quiz").at(-1);
    expect(view).toEqual({
      type: "quiz",
      view: {
        phase: "ranking",
        scope: "superchat",
        entries: [{ rank: 1, name: "bさん", score: 500 }],
      },
    });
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

  it.each([
    ["en", mainDictionaries.en],
    ["ja", mainDictionaries.ja],
  ])(
    "ルームの作成が上限で断られたら、サーバーの code から %s の文を操作窓に出す",
    async (_locale, texts) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          Response.json(
            { error: "server's english", code: "room-creation-limited" },
            { status: 429 },
          ),
        ),
      );
      const controller = newController(
        roomStore({ load: async () => null }),
        undefined,
        undefined,
        texts,
      );
      await controller.start();
      await controller.createRoom();

      expect(lastState()).toEqual({
        kind: "error",
        reason: "create",
        message: texts.createRoomErrors["room-creation-limited"],
        room: null,
      });
    },
  );

  it("サーバーが code の無い断り方をしたら、サーバーの文は出さず、作れなかったという決まりの文を出す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "server's english" }, { status: 429 })),
    );
    const controller = newController(
      roomStore({ load: async () => null }),
      undefined,
      undefined,
      mainDictionaries.ja,
    );
    await controller.start();
    await controller.createRoom();

    expect(lastState()).toEqual({
      kind: "error",
      reason: "create",
      message: mainDictionaries.ja.createFailed,
      room: null,
    });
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

    it("サーバーが 400 (code つき) で断ったら、その code の文を操作窓に出す", async () => {
      stubServer(() =>
        Response.json({ error: "server's english", code: "google-unavailable" }, { status: 400 }),
      );
      const controller = newController(roomStore({ load: async () => null }));
      await controller.start();
      await controller.createRoom({ access: "google" });
      expect(lastState()).toEqual({
        kind: "error",
        reason: "create",
        message: mainDictionaries.en.createRoomErrors["google-unavailable"],
        room: null,
      });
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
        message: mainDictionaries.en.domainFormat,
        room: null,
      });
    });

    it.each([
      ["書式", { access: "google", allowedDomains: ["not a domain"] }, "domainFormat"],
      [
        "個数",
        { access: "google", allowedDomains: Array.from({ length: 11 }, (_, i) => `a${i}.com`) },
        "domainsTooMany",
      ],
      [
        "Google でないルーム",
        { access: "nickname", allowedDomains: ["example.com"] },
        "domainsNeedGoogle",
      ],
    ] as const)(
      "指定の誤り (%s) は、日本語の辞書の文で操作窓に出す",
      async (_label, options, key) => {
        stubServer();
        const controller = newController(
          roomStore({ load: async () => null }),
          undefined,
          undefined,
          mainDictionaries.ja,
        );
        await controller.start();
        await controller.createRoom(options);
        expect(lastState()).toMatchObject({ kind: "error", message: mainDictionaries.ja[key] });
      },
    );
  });

  describe("復元・終了・切り替えの競合", () => {
    const NEW_ROOM_ID = "created-room-0123456789";
    const gate = (): { wait: Promise<void>; open: () => void } => {
      let open = (): void => {};
      const wait = new Promise<void>((resolve) => (open = resolve));
      return { wait, open };
    };
    const roomPosts = vi.fn();
    let postedPublicKey = "";
    /** `answerAfter` があれば、ルームを作る応答をそれまで待たせる。 */
    const stubCreate = (answerAfter?: Promise<void>): void => {
      roomPosts.mockClear();
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: URL, init?: RequestInit) => {
          if (url.pathname !== "/api/rooms") return Response.json({ ticket: "t" });
          roomPosts();
          postedPublicKey = (JSON.parse(String(init?.body)) as { publicKey: string }).publicKey;
          await answerAfter;
          return Response.json(
            {
              roomId: NEW_ROOM_ID,
              hostKey: "k",
              joinUrl: "",
              expiresAt: Date.now() + 3_600_000,
            },
            { status: 201 },
          );
        }),
      );
    };
    const stateKind = (controller: RoomController): string | undefined =>
      controller.initialControlEvents().find((e) => e.type === "state")?.state.kind;
    /** 追記だけを、合図が来るまで待たせる (合図のあと resolve か reject)。 */
    const slowAppend = (log: CommentLog, wait: Promise<void>, failure?: Error): CommentLog => ({
      ...log,
      append: async (incoming) => {
        await wait;
        if (failure) throw failure;
        return log.append(incoming);
      },
    });

    it("起動して保存されたルームが無いと分かるまでは「読み込み中」で、作れない。分かったらルーム無しになる", async () => {
      stubCreate();
      const load = gate();
      const controller = newController(
        roomStore({
          load: async () => {
            await load.wait;
            return null;
          },
        }),
      );
      const starting = controller.start();
      await flush();
      expect(stateKind(controller)).toBe("loading");
      await controller.createRoom();
      expect(roomPosts).not.toHaveBeenCalled();

      load.open();
      await starting;
      expect(lastState()).toEqual({ kind: "no-room" });
    });

    it("ルームを終えている間は、作成も 2 回目の終了もできない。終わったらルーム無しになる", async () => {
      stubCreate();
      const cleared = gate();
      const clear = vi.fn(async () => cleared.wait);
      const { controller } = await startWith(roomStore({ clear }));
      const ending = controller.endRoom();
      await flush();
      expect(stateKind(controller)).toBe("ending");
      await controller.createRoom();
      await controller.endRoom();
      expect(roomPosts).not.toHaveBeenCalled();
      expect(clear).toHaveBeenCalledTimes(1);

      cleared.open();
      await ending;
      expect(lastState()).toEqual({ kind: "no-room" });
      expect(FakeSocket.current?.closed).toBe(true);
    });

    it("ルーム無しのときの終了は何もしない", async () => {
      const clear = vi.fn(async () => {});
      const controller = newController(roomStore({ load: async () => null, clear }));
      await controller.start();
      await controller.endRoom();
      expect(clear).not.toHaveBeenCalled();
    });

    it("保存した鍵を消せなかったら、ルームを持ったまま保存エラーにして、終了をやり直せる", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      let failing = true;
      const clear = vi.fn(async () => {
        if (failing) throw new Error("EPERM");
      });
      const { controller } = await startWith(roomStore({ clear }));
      await expect(controller.endRoom()).rejects.toThrow("EPERM");
      expect(lastState()).toMatchObject({
        kind: "error",
        reason: "storage",
        room: { roomId: ROOM_ID },
      });
      expect(controller.joinUrl()).toBe(`${ORIGIN}/r/${ROOM_ID}`);

      failing = false;
      await controller.endRoom();
      expect(lastState()).toEqual({ kind: "no-room" });
    });

    it("復元の途中でルームを終えたら、あとから戻ってきた復元で履歴を戻さず、接続もしない", async () => {
      await fs.mkdir(path.join(dir, "rooms"), { recursive: true });
      await fs.writeFile(FakeSocket.logFile, `${JSON.stringify(comment(1))}\n`);
      const opened = gate();
      vi.mocked(openCommentLog).mockImplementationOnce(async (file) => {
        await opened.wait;
        return (
          await vi.importActual<typeof import("./commentLog")>("./commentLog")
        ).openCommentLog(file);
      });
      const controller = newController(roomStore());
      const starting = controller.start();
      await flush();
      await controller.endRoom();
      overlay = [];
      control = [];
      opened.open();
      await starting;
      await flush();

      expect(lastState()).toBeUndefined();
      expect(stateKind(controller)).toBe("no-room");
      expect(controller.exportSource()).toBeNull();
      expect(control.filter((e) => e.type === "history")).toEqual([]);
      expect(overlay.filter((e) => e.type === "history")).toEqual([]);
      expect(FakeSocket.current).toBeUndefined();
    });

    it("終えている最中に旧ルームの追記が失敗しても、保存エラーにせず、終了を二重に始めさせない", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const actual = await vi.importActual<typeof import("./commentLog")>("./commentLog");
      const appended = gate();
      const cleared = gate();
      vi.mocked(openCommentLog).mockImplementationOnce(async (file) =>
        slowAppend(await actual.openCommentLog(file), appended.wait, new Error("ENOSPC")),
      );
      const { socket, controller } = await startWith(
        roomStore({ clear: async () => cleared.wait }),
      );
      await deliver(socket, { type: "comment", comment: await sealed(1) });
      const ending = controller.endRoom();
      appended.open();
      await flush();
      expect(stateKind(controller)).toBe("ending");

      cleared.open();
      await ending;
      expect(lastState()).toEqual({ kind: "no-room" });
    });

    describe("作成・読み込み・終了の途中で状態が動くとき", () => {
      const rejectOpen = (error: Error, wait: Promise<void>): void => {
        vi.mocked(openCommentLog).mockImplementationOnce(async () => {
          await wait;
          throw error;
        });
      };

      it("作成の応答を待っている間に、旧ルームの追記が失敗しても、作成中の状態を変えない", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const answered = gate();
        const appended = gate();
        stubCreate(answered.wait);
        const actual = await vi.importActual<typeof import("./commentLog")>("./commentLog");
        vi.mocked(openCommentLog).mockImplementationOnce(async (file) =>
          slowAppend(await actual.openCommentLog(file), appended.wait, new Error("ENOSPC")),
        );
        const { socket, controller } = await start();
        await deliver(socket, { type: "comment", comment: await sealed(1) });
        socket.emit("close", { code: 1001 });
        const creating = controller.createRoom();
        await flush();
        appended.open();
        await flush();
        expect(stateKind(controller)).toBe("creating");
        await controller.createRoom();
        expect(roomPosts).toHaveBeenCalledTimes(1);

        answered.open();
        await creating;
        expect(lastState()).toMatchObject({ kind: "connecting", room: { roomId: NEW_ROOM_ID } });
      });

      it("起動時の旧ルームの記録の読み込みが、作成中に失敗しても、作成中の状態を変えない", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const answered = gate();
        const opened = gate();
        stubCreate(answered.wait);
        rejectOpen(new Error("EACCES"), opened.wait);
        const expired = { ...stored, room: { ...stored.room, expiresAt: Date.now() - 1 } };
        const controller = newController(roomStore({ load: async () => expired }));
        const starting = controller.start();
        await flush();
        expect(stateKind(controller)).toBe("expired");
        const creating = controller.createRoom();
        await flush();
        opened.open();
        await starting;
        await flush();
        expect(stateKind(controller)).toBe("creating");
        answered.open();
        await creating;
        expect(lastState()).toMatchObject({ kind: "connecting", room: { roomId: NEW_ROOM_ID } });
      });

      it("新しいルームの記録を開けなくても、操作窓に旧ルームのコメントを残さない", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        stubCreate();
        const { socket, controller } = await start();
        await deliver(socket, { type: "snapshot", comments: [await sealed(1)] });
        socket.emit("close", { code: 1001 });
        vi.mocked(openCommentLog).mockRejectedValueOnce(new Error("EACCES"));
        await controller.createRoom();
        expect(lastState()).toMatchObject({ kind: "error", reason: "storage" });
        expect(control.filter((e) => e.type === "history").at(-1)).toEqual({
          type: "history",
          comments: [],
          exportable: false,
        });
      });

      it("保存できた新しいルームの記録を開けなかったら、そのルームを持ったまま保存エラーにし、作り直して鍵を上書きさせない", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        stubCreate();
        const save = vi.fn(async () => {});
        const controller = newController(roomStore({ load: async () => null, save }));
        await controller.start();
        vi.mocked(openCommentLog).mockRejectedValueOnce(new Error("EACCES"));
        await controller.createRoom();
        expect(lastState()).toMatchObject({
          kind: "error",
          reason: "storage",
          room: { roomId: NEW_ROOM_ID },
        });
        await controller.createRoom();
        expect(save).toHaveBeenCalledTimes(1);
        await controller.endRoom();
        expect(lastState()).toEqual({ kind: "no-room" });
      });

      it("旧ルームの記録の読み込み中に作成が失敗しても、読み終えた一覧を出す", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        vi.stubGlobal(
          "fetch",
          vi.fn(async () => new Response("", { status: 500 })),
        );
        await fs.mkdir(path.join(dir, "rooms"), { recursive: true });
        await fs.writeFile(FakeSocket.logFile, `${JSON.stringify(comment(1))}\n`);
        const opened = gate();
        const actual = await vi.importActual<typeof import("./commentLog")>("./commentLog");
        vi.mocked(openCommentLog).mockImplementationOnce(async (file) => {
          await opened.wait;
          return actual.openCommentLog(file);
        });
        const expired = { ...stored, room: { ...stored.room, expiresAt: Date.now() - 1 } };
        const controller = newController(roomStore({ load: async () => expired }));
        const starting = controller.start();
        await flush();
        await controller.createRoom();
        expect(lastState()).toMatchObject({ kind: "error", reason: "create" });
        opened.open();
        await starting;
        expect(control.filter((e) => e.type === "history").at(-1)).toEqual({
          type: "history",
          comments: [comment(1)],
          exportable: true,
        });
        expect(lastState()).toMatchObject({ kind: "error", reason: "create" });
        expect(FakeSocket.current).toBeUndefined();
      });

      it("作成に失敗したら、旧ルームの一覧は残り、コメントの削除は記録に反映される", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        vi.stubGlobal(
          "fetch",
          vi.fn(async (url: URL) =>
            url.pathname === "/api/rooms"
              ? new Response("", { status: 500 })
              : Response.json({ ticket: "t" }),
          ),
        );
        const { socket, controller } = await start();
        await deliver(socket, {
          type: "snapshot",
          comments: [await sealed(1), await sealed(2)],
        });
        socket.emit("close", { code: 1001 });
        await controller.createRoom();
        expect(lastState()).toMatchObject({ kind: "error", reason: "create" });
        await controller.deleteComment("c-1");
        expect(control.filter((e) => e.type === "history").at(-1)).toEqual({
          type: "history",
          comments: [comment(2)],
          exportable: true,
        });
        const lines = (await fs.readFile(FakeSocket.logFile, "utf8")).split("\n").filter(Boolean);
        expect(lines).toHaveLength(1);
      });

      it("旧ルームの処理待ちのコメントは旧ルームの記録に残り、新ルームの処理を待たせず、新ルームへ ack しない", async () => {
        stubCreate();
        const appended = gate();
        const actual = await vi.importActual<typeof import("./commentLog")>("./commentLog");
        vi.mocked(openCommentLog).mockImplementationOnce(async (file) =>
          slowAppend(await actual.openCommentLog(file), appended.wait),
        );
        const { socket, controller } = await start();
        await deliver(socket, { type: "comment", comment: await sealed(1) });
        await deliver(socket, { type: "comment", comment: await sealed(2) });
        socket.emit("close", { code: 1001 });
        await controller.createRoom();
        const next = await openSocket();

        const fromB = {
          ...comment(7),
          id: "b-7",
          body: (await seal(
            "Bのコメント",
            decodeBase64Url(postedPublicKey) as Uint8Array<ArrayBuffer>,
            NEW_ROOM_ID,
          )) as SealedBody,
        };
        await deliver(next, { type: "comment", comment: fromB });
        expect(next.acks.map((a) => a.seq)).toEqual([7]);

        appended.open();
        await flush();
        expect(next.acks.map((a) => a.seq)).toEqual([7]);
        const lines = (await fs.readFile(FakeSocket.logFile, "utf8")).split("\n").filter(Boolean);
        expect(lines).toHaveLength(2);
        expect(controller.joinUrl()).toBe(`${ORIGIN}/r/${NEW_ROOM_ID}`);
      });

      it("終了の要求だけでは読み込み中の記録を捨てない。鍵を消せなかったあとに読み終えたら、履歴と書き出しが使える", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        await fs.mkdir(path.join(dir, "rooms"), { recursive: true });
        await fs.writeFile(FakeSocket.logFile, `${JSON.stringify(comment(1))}\n`);
        const opened = gate();
        const actual = await vi.importActual<typeof import("./commentLog")>("./commentLog");
        vi.mocked(openCommentLog).mockImplementationOnce(async (file) => {
          await opened.wait;
          return actual.openCommentLog(file);
        });
        const controller = newController(
          roomStore({
            clear: async () => {
              throw new Error("EPERM");
            },
          }),
        );
        const starting = controller.start();
        await flush();
        await expect(controller.endRoom()).rejects.toThrow("EPERM");
        opened.open();
        await starting;
        await flush();

        expect(controller.exportSource()?.comments).toEqual([comment(1)]);
        expect(control.filter((e) => e.type === "history").at(-1)).toEqual({
          type: "history",
          comments: [comment(1)],
          exportable: true,
        });
      });

      it("終えている最中に記録の読み込みが失敗しても、保存エラーにしない", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const opened = gate();
        const cleared = gate();
        rejectOpen(new Error("EACCES"), opened.wait);
        const controller = newController(roomStore({ clear: async () => cleared.wait }));
        const starting = controller.start();
        await flush();
        const ending = controller.endRoom();
        opened.open();
        await starting;
        await flush();
        expect(stateKind(controller)).toBe("ending");
        cleared.open();
        await ending;
        expect(stateKind(controller)).toBe("no-room");
      });
    });

    describe("ルームを切り替えるとき", () => {
      /** A に接続し、A の追記を止めたまま 1 件届け、A を期限切れにして B を作り始める。B の記録を開くところで止める。 */
      const switchWhileAppending = async (failure?: Error) => {
        stubCreate();
        const appended = gate();
        const opened = gate();
        const actual = await vi.importActual<typeof import("./commentLog")>("./commentLog");
        vi.mocked(openCommentLog)
          .mockImplementationOnce(async (file) =>
            slowAppend(await actual.openCommentLog(file), appended.wait, failure),
          )
          .mockImplementationOnce(async (file) => {
            await opened.wait;
            return actual.openCommentLog(file);
          });
        const { socket, controller } = await start();
        await deliver(socket, { type: "comment", comment: await sealed(1) });
        socket.emit("close", { code: 1001 });
        expect(lastState()).toMatchObject({ kind: "expired" });
        overlay = [];
        control = [];
        const creating = controller.createRoom();
        await flush();
        expect(overlay).toContainEqual({ type: "room-left" });
        return { controller, creating, appended, opened };
      };

      it("切り替えの前に押された旧ルームのコメントの削除は、成功扱いにしない", async () => {
        const { creating, appended, opened, controller } = await switchWhileAppending();
        await expect(controller.deleteComment("c-1")).rejects.toThrow();
        appended.open();
        opened.open();
        await creating;
        await expect(controller.deleteComment("c-1")).rejects.toThrow();
      });

      it("旧ルームの追記が切り替えの途中で終わっても、旧ルームのコメントを流さない", async () => {
        const { creating, appended, opened } = await switchWhileAppending();
        appended.open();
        await flush();
        expect(overlay.filter((e) => e.type === "comment")).toEqual([]);
        expect(control.filter((e) => e.type === "comment")).toEqual([]);
        opened.open();
        await creating;
        expect(overlay.at(-1)).toEqual({ type: "history", comments: [] });
      });

      it("旧ルームの追記が切り替えの途中で失敗しても、新しいルームを保存エラーにしない", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const { creating, appended, opened } = await switchWhileAppending(new Error("ENOSPC"));
        appended.open();
        await flush();
        opened.open();
        await creating;
        expect(lastState()).toMatchObject({ kind: "connecting", room: { roomId: NEW_ROOM_ID } });
      });
    });
  });

  describe("書き出せるか (exportable)", () => {
    const lastHistory = () => {
      const last = control.filter((e) => e.type === "history").at(-1);
      if (last?.type !== "history") throw new Error("history が出ていない");
      return last;
    };

    it("記録を開けたルームは書き出せる。操作窓が読み込み直しても同じ", async () => {
      const { controller } = await start();
      expect(lastHistory().exportable).toBe(true);
      expect(controller.initialControlEvents()).toContainEqual(
        expect.objectContaining({ type: "history", exportable: true }),
      );
      expect(controller.exportSource()).not.toBeNull();
    });

    it("記録を開けなかったルームは、書き出せないと知らせる。ルームを持っているのに書き出す元が無い状態を、操作窓が知れる", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(openCommentLog).mockRejectedValueOnce(new Error("EACCES"));
      const controller = newController(roomStore());
      await controller.start();
      await flush();

      expect(controller.exportSource()).toBeNull();
      expect(lastHistory().exportable).toBe(false);
      expect(controller.initialControlEvents()).toContainEqual(
        expect.objectContaining({ type: "history", exportable: false }),
      );
      // オーバーレイ向けの history には載せない。
      expect(overlay.filter((e) => e.type === "history").at(-1)).toEqual({
        type: "history",
        comments: [],
      });
    });

    it("記録を開けたあとの追記の失敗では、書き出しは使えたまま", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const actual = await vi.importActual<typeof import("./commentLog")>("./commentLog");
      vi.mocked(openCommentLog).mockImplementationOnce(async (file) => {
        const log = await actual.openCommentLog(file);
        return { ...log, append: async () => Promise.reject(new Error("ENOSPC")) };
      });
      const { socket, controller } = await start();
      await deliver(socket, { type: "comment", comment: await sealed(1) });

      expect(lastState()).toMatchObject({ kind: "error", reason: "storage" });
      expect(controller.exportSource()).not.toBeNull();
      expect(controller.initialControlEvents()).toContainEqual(
        expect.objectContaining({ type: "history", exportable: true }),
      );
    });

    it("ルームを終えたら書き出せない", async () => {
      const { controller } = await start();
      await controller.endRoom();
      expect(lastHistory().exportable).toBe(false);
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
