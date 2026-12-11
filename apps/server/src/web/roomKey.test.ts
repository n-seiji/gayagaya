import { encodeBase64Url, generateRoomKeyPair } from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import { createRoomKeyStore } from "./roomKey";

const fakeStorage = (): Pick<Storage, "getItem" | "setItem" | "removeItem"> => {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
};

const newKey = async (): Promise<string> =>
  encodeBase64Url((await generateRoomKeyPair()).publicKey);

describe("ルームの公開鍵の保存", () => {
  it("参加したときの鍵を使い続ける (あとでサーバーが別の鍵を返しても替えない)", async () => {
    const store = createRoomKeyStore(fakeStorage());
    const [joined, later] = [await newKey(), await newKey()];
    expect(store.pin("room-a", joined)).toBe(joined);
    expect(store.pin("room-a", later)).toBe(joined);
  });

  it("ルームごとに別々に持つ", async () => {
    const store = createRoomKeyStore(fakeStorage());
    const [a, b] = [await newKey(), await newKey()];
    store.pin("room-a", a);
    expect(store.pin("room-b", b)).toBe(b);
  });

  it("退出すると忘れ、次はサーバーの鍵を使う", async () => {
    const store = createRoomKeyStore(fakeStorage());
    const [first, second] = [await newKey(), await newKey()];
    store.pin("room-a", first);
    store.forget("room-a");
    expect(store.pin("room-a", second)).toBe(second);
  });

  it("保存した値が鍵の形でなければ、サーバーの鍵で置き換える", async () => {
    const storage = fakeStorage();
    storage.setItem("gayagaya:roomKey:room-a", "broken");
    const fresh = await newKey();
    expect(createRoomKeyStore(storage).pin("room-a", fresh)).toBe(fresh);
  });

  it("保存できない環境でも、サーバーの鍵で続けられる", async () => {
    const failing = {
      getItem: (): string | null => {
        throw new Error("blocked");
      },
      setItem: (): void => {
        throw new Error("blocked");
      },
      removeItem: (): void => {
        throw new Error("blocked");
      },
    };
    const fresh = await newKey();
    const store = createRoomKeyStore(failing);
    expect(store.pin("room-a", fresh)).toBe(fresh);
    expect(() => store.forget("room-a")).not.toThrow();
  });
});
