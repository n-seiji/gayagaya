import fs from "node:fs/promises";
import path from "node:path";
import { roomIdSchema } from "@gaya/shared";
import { safeStorage } from "electron";
import * as v from "valibot";
import type { RoomSession } from "../shared/types";
import { UserFacingError } from "./userFacingError";

/**
 * 現在のルームの保存。ホストの鍵は safeStorage で暗号化して保存し、renderer には渡さない。
 * 暗号化が使えない環境では保存を拒否する (平文では書かない)。
 */
const storedRoomSchema = v.object({
  roomId: roomIdSchema,
  joinUrl: v.string(),
  expiresAt: v.number(),
  hostKey: v.string(), // base64 (暗号化済み)
});

export type StoredRoom = Readonly<{ room: RoomSession; hostKey: string }>;

export type RoomStore = Readonly<{
  canPersist: () => Promise<boolean>;
  save: (stored: StoredRoom) => Promise<void>;
  load: () => Promise<StoredRoom | null>;
  clear: () => Promise<void>;
}>;

export const createRoomStore = (file: string): RoomStore => ({
  canPersist: () => safeStorage.isAsyncEncryptionAvailable(),

  save: async ({ room, hostKey }) => {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) {
      throw new UserFacingError(
        "この環境では OS の暗号化が使えないため、ルームの鍵を保存できません",
      );
    }
    const encrypted = (await safeStorage.encryptStringAsync(hostKey)).toString("base64");
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify({ ...room, hostKey: encrypted }, null, 2), {
      mode: 0o600,
    });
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
      throw new UserFacingError("保存されたルームの情報が壊れています");
    }
    const stored = v.safeParse(storedRoomSchema, json);
    if (!stored.success) throw new UserFacingError("保存されたルームの情報が壊れています");
    const { hostKey, ...room } = stored.output;
    try {
      const decrypted = await safeStorage.decryptStringAsync(Buffer.from(hostKey, "base64"));
      return { room, hostKey: decrypted.result };
    } catch (error) {
      console.error(error);
      throw new UserFacingError("保存されたルームの鍵を読み出せませんでした");
    }
  },

  clear: async () => {
    await fs.rm(file, { force: true });
  },
});
