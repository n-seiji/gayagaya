import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it, vi } from "vitest";
import { buildAppMenuTemplate, RELEASES_URL } from "./appMenu";
import { mainDictionaries } from "./texts";

const en = mainDictionaries.en;

const appSubmenu = (template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  template[0]?.submenu as MenuItemConstructorOptions[];

describe("buildAppMenuTemplate", () => {
  it("アプリ名のメニューの About のすぐ下に Check for Updates… を置く", () => {
    const template = buildAppMenuTemplate({
      appName: "gayagaya",
      checkForUpdatesLabel: en.checkForUpdates,
      openUrl: vi.fn(),
    });
    expect(template[0]?.label).toBe("gayagaya");
    const items = appSubmenu(template);
    expect(items[0]?.role).toBe("about");
    expect(items[1]?.label).toBe("Check for Updates…");
  });

  it("押すと、最新リリースのページだけを開く", () => {
    const openUrl = vi.fn();
    const click = appSubmenu(
      buildAppMenuTemplate({
        appName: "gayagaya",
        checkForUpdatesLabel: en.checkForUpdates,
        openUrl,
      }),
    )[1]?.click;
    expect(click).toBeTypeOf("function");
    (click as () => void)();
    expect(openUrl).toHaveBeenCalledExactlyOnceWith(RELEASES_URL);
    expect(RELEASES_URL).toBe("https://github.com/n-seiji/gayagaya/releases/latest");
  });
});
