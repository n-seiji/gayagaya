import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DisplayInfo } from "../shared/types";
import { createOverlayDisplayStore, resolveOverlayDisplay } from "./overlayDisplay";

const display = (id: number, primary = false): DisplayInfo => ({
  id,
  name: "",
  bounds: { x: id * 1000, y: 0, width: 1920, height: 1080 },
  primary,
});

const displays = [display(1, true), display(2), display(3)];

describe("resolveOverlayDisplay", () => {
  it("保存した id のディスプレイがつながっていれば、それを使う", () => {
    expect(resolveOverlayDisplay(displays, 2).id).toBe(2);
  });

  it("保存が無ければプライマリ", () => {
    expect(resolveOverlayDisplay(displays, undefined).id).toBe(1);
  });

  it("保存したディスプレイが外れていればプライマリ", () => {
    expect(resolveOverlayDisplay(displays, 9).id).toBe(1);
  });

  it("再びつながれば、保存した方へ戻る", () => {
    const without = displays.filter(({ id }) => id !== 2);
    expect(resolveOverlayDisplay(without, 2).id).toBe(1);
    expect(resolveOverlayDisplay(displays, 2).id).toBe(2);
  });
});

describe("createOverlayDisplayStore", () => {
  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "gayagaya-overlay-"));
    file = path.join(dir, "overlay.json");
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("ファイルが無ければ未保存", async () => {
    expect(await createOverlayDisplayStore(file).load()).toBeUndefined();
  });

  it("書いた id を読み戻せる", async () => {
    await createOverlayDisplayStore(file).save(2);
    expect(await createOverlayDisplayStore(file).load()).toBe(2);
  });

  it("壊れたファイルは未保存として扱う (好みの設定なので、起動を止めない)", async () => {
    await fs.writeFile(file, "{not json");
    expect(await createOverlayDisplayStore(file).load()).toBeUndefined();
    await fs.writeFile(file, JSON.stringify({ displayId: "x" }));
    expect(await createOverlayDisplayStore(file).load()).toBeUndefined();
  });
});
