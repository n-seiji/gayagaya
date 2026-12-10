import fs from "node:fs/promises";
import type { Comment } from "@gayagaya/shared";
import type { RoomSession } from "../shared/types";

export type ExportPayload = Readonly<{
  room: Omit<RoomSession, "access">;
  exportedAt: string;
  comments: readonly Comment[];
}>;

const pad = (value: number, width = 2): string => String(value).padStart(width, "0");

/** `gayagaya-<ルーム ID>-<年月日>-<時分>.json` (手元の時刻)。 */
export const exportFileName = (roomId: string, now: Date): string =>
  `gayagaya-${roomId}-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.json`;

/** 書き出す内容。ルームの情報にホストの鍵は含めない。コメントは古い順。 */
export const buildExportPayload = (
  room: RoomSession,
  comments: readonly Comment[],
  now: Date,
): ExportPayload => ({
  room: { roomId: room.roomId, joinUrl: room.joinUrl, expiresAt: room.expiresAt },
  exportedAt: now.toISOString(),
  comments: [...comments].sort((a, b) => a.seq - b.seq),
});

export const writeExport = async (file: string, payload: ExportPayload): Promise<void> => {
  await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
};
