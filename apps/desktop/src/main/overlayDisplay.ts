import fs from "node:fs/promises";
import path from "node:path";
import * as v from "valibot";
import type { DisplayInfo } from "../shared/types";

/** 保存した id のディスプレイがつながっていればそれ、無ければプライマリ。 */
export const resolveOverlayDisplay = (
  displays: readonly DisplayInfo[],
  savedId: number | undefined,
): DisplayInfo =>
  displays.find(({ id }) => id === savedId) ??
  displays.find(({ primary }) => primary) ??
  displays[0]!;

const storedSchema = v.object({ displayId: v.number() });

export type OverlayDisplayStore = Readonly<{
  load: () => Promise<number | undefined>;
  save: (displayId: number) => Promise<void>;
}>;

/** 選んだディスプレイの id の保存。好みの設定なので、壊れていても起動は止めず、未保存として扱う。 */
export const createOverlayDisplayStore = (file: string): OverlayDisplayStore => ({
  load: async () => {
    try {
      const stored = v.safeParse(storedSchema, JSON.parse(await fs.readFile(file, "utf8")));
      return stored.success ? stored.output.displayId : undefined;
    } catch {
      return undefined;
    }
  },

  save: async (displayId) => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.tmp`;
    await fs.writeFile(temp, JSON.stringify({ displayId }), { mode: 0o600 });
    await fs.rename(temp, file);
  },
});
