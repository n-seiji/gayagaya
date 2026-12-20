import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mainDictionaries } from "./texts";

// safeStorage は OS の鍵束を使うので、可逆な目印を付けるだけの代役に差し替える。
vi.mock("electron", () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (text: string) => Buffer.from(`enc:${text}`),
    decryptStringAsync: async (data: Buffer) => ({
      result: data.toString("utf8").replace(/^enc:/, ""),
    }),
  },
}));

const { createRoomStore } = await import("./roomStore");
const { createRoomKeys } = await import("./roomKeys");

const room = { roomId: "room-0123456789abcdef", expiresAt: 1_800_000_000_000, access: "google" };
let dir: string;
let file: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "gayagaya-store-"));
  file = path.join(dir, "room.json");
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("createRoomStore", () => {
  it("ホストの鍵と秘密鍵は暗号化して書き、読み戻せる。公開鍵は平文でよい", async () => {
    const { stored: keys } = await createRoomKeys();
    const store = createRoomStore(file, mainDictionaries.en);
    await store.save({ room: { ...room, access: "google" }, hostKey: "host-secret", keys });

    const onDisk = await fs.readFile(file, "utf8");
    expect(onDisk).not.toContain("host-secret");
    expect(onDisk).not.toContain(keys.privateKey);
    expect(onDisk).toContain(keys.publicKey);
    expect(await store.load()).toEqual({
      room: { ...room, access: "google" },
      hostKey: "host-secret",
      keys,
    });
  });

  it("コメントに封をする前の版 (0.0.1) が保存したルームは、壊れたものとして扱わず、無いものとして消す", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await fs.writeFile(
      file,
      JSON.stringify({ ...room, hostKey: Buffer.from("enc:k").toString("base64") }),
    );
    const store = createRoomStore(file, mainDictionaries.en);

    expect(await store.load()).toBeNull();
    await expect(fs.stat(file)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("JSON でないファイルは、壊れているとして断る", async () => {
    await fs.writeFile(file, "{oops");
    await expect(createRoomStore(file, mainDictionaries.en).load()).rejects.toThrow(
      "The saved room data is damaged.",
    );
  });
});
