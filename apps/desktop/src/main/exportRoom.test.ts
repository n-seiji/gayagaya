import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Comment } from "@gayagaya/shared";
import { afterEach, describe, expect, it } from "vitest";
import type { RoomSession } from "../shared/types";
import { buildExportPayload, exportFileName, writeExport } from "./exportRoom";

const room: RoomSession = {
  roomId: "room-abc",
  joinUrl: "https://x.test/r/room-abc",
  access: "nickname",
  expiresAt: 5000,
};
const comment = (seq: number): Comment => ({
  id: `c-${seq}`,
  body: `コメント ${seq}`,
  direction: "rtl",
  superchatAmount: seq === 2 ? 500 : null,
  flowSpeed: "normal",
  textSize: "medium",
  seq,
  createdAt: seq,
  user: { id: "u-1", name: "Aさん" },
});

describe("exportFileName", () => {
  it("ルーム ID と、手元の時刻の年月日-時分から作る", () => {
    expect(exportFileName("room-abc", new Date(2026, 11, 9, 7, 5))).toBe(
      "gayagaya-room-abc-20261209-0705.json",
    );
  });
});

describe("buildExportPayload", () => {
  it("ルームの情報・書き出し時刻・コメントを、seq の古い順で載せる", () => {
    const payload = buildExportPayload(room, [comment(3), comment(1), comment(2)], new Date(0));
    expect(payload).toEqual({
      room: { roomId: "room-abc", joinUrl: "https://x.test/r/room-abc", expiresAt: 5000 },
      exportedAt: "1970-01-01T00:00:00.000Z",
      comments: [comment(1), comment(2), comment(3)],
    });
  });
});

describe("writeExport", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  });

  it("整形した JSON をファイルに書く", async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "gayagaya-export-"));
    const target = path.join(dir, "out.json");
    const payload = buildExportPayload(room, [comment(1)], new Date(0));
    await writeExport(target, payload);
    const text = await fs.readFile(target, "utf8");
    expect(JSON.parse(text)).toEqual(payload);
    expect(text).toContain('\n  "room"');
  });
});
