import fs from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_ROOM_ACCESS,
  publicKeySchema,
  roomAccessSchema,
  roomIdSchema,
} from "@gayagaya/shared";
import { safeStorage } from "electron";
import * as v from "valibot";
import type { RoomSession } from "../shared/types";
import type { StoredKeys } from "./roomKeys";
import { UserFacingError } from "./userFacingError";

/**
 * 現在のルームの保存。ホストの鍵と、コメントの封を開ける秘密鍵は safeStorage で暗号化して保存し、renderer には渡さない。
 * 暗号化が使えない環境では保存を拒否する (平文では書かない)。
 */
const storedRoomSchema = v.object({
  roomId: roomIdSchema,
  expiresAt: v.number(),
  // 参加方法を入れる前に保存したルームには無い。そのときはニックネームのルームとして読む。
  access: v.optional(roomAccessSchema, DEFAULT_ROOM_ACCESS),
  hostKey: v.string(), // base64 (暗号化済み)
  // コメントに封をするようにする前 (0.0.1) に保存したルームには無い。そのルームは封を開けられないので、使わずに消す。
  publicKey: v.optional(publicKeySchema),
  privateKey: v.optional(v.string()), // base64 (暗号化済み)
});

/** 保存するルームの情報。参加用 URL は保存せず、読み込むたびに接続先から作る。 */
export type StoredRoom = Readonly<{
  room: Omit<RoomSession, "joinUrl">;
  hostKey: string;
  keys: StoredKeys;
}>;

export type RoomStore = Readonly<{
  canPersist: () => Promise<boolean>;
  save: (stored: StoredRoom) => Promise<void>;
  load: () => Promise<StoredRoom | null>;
  clear: () => Promise<void>;
}>;

export const createRoomStore = (file: string): RoomStore => ({
  canPersist: () => safeStorage.isAsyncEncryptionAvailable(),

  save: async ({ room, hostKey, keys }) => {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) {
      throw new UserFacingError("Can't save the room key: OS encryption isn't available here.");
    }
    const encrypt = async (secret: string): Promise<string> =>
      (await safeStorage.encryptStringAsync(secret)).toString("base64");
    const stored = {
      ...room,
      hostKey: await encrypt(hostKey),
      publicKey: keys.publicKey,
      privateKey: await encrypt(keys.privateKey),
    };
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify(stored, null, 2), { mode: 0o600 });
  },

  load: async () => {
    let text: string;
    try {
      text = await fs.readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new UserFacingError("The saved room data is damaged.");
    }
    const stored = v.safeParse(storedRoomSchema, json);
    if (!stored.success) throw new UserFacingError("The saved room data is damaged.");
    const { hostKey, publicKey, privateKey, ...room } = stored.output;
    if (publicKey === undefined || privateKey === undefined) {
      console.warn("Discarded a saved room that was made before comments were encrypted.");
      await fs.rm(file, { force: true });
      return null;
    }
    const decrypt = async (secret: string): Promise<string> =>
      (await safeStorage.decryptStringAsync(Buffer.from(secret, "base64"))).result;
    try {
      return {
        room,
        hostKey: await decrypt(hostKey),
        keys: { publicKey, privateKey: await decrypt(privateKey) },
      };
    } catch (error) {
      console.error(error);
      throw new UserFacingError("Couldn't read the saved room key.");
    }
  },

  clear: async () => {
    await fs.rm(file, { force: true });
  },
});
