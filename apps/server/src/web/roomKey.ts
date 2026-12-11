import { publicKeySchema } from "@gayagaya/shared";
import * as v from "valibot";

type KeyStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const storageKey = (roomId: string): string => `gayagaya:roomKey:${roomId}`;

/**
 * 参加したときにサーバーから受け取ったルームの公開鍵を、退出するまでブラウザに持つ。
 * 再読み込みのたびにサーバーの値へ付け替えないので、参加したあとで公開鍵が差し替わっても、封のあて先は変わらない。
 * 保存できない環境 (プライベートモードなど) では、毎回サーバーの鍵を使う。
 */
export const createRoomKeyStore = (storage: KeyStorage) => {
  const read = (roomId: string): string | null => {
    try {
      const stored = storage.getItem(storageKey(roomId));
      return v.is(publicKeySchema, stored) ? stored : null;
    } catch {
      return null;
    }
  };

  return {
    /** 保存済みの鍵があればそれを、無ければサーバーの鍵を保存して返す。 */
    pin: (roomId: string, fromServer: string): string => {
      const stored = read(roomId);
      if (stored !== null) return stored;
      try {
        storage.setItem(storageKey(roomId), fromServer);
      } catch {
        // 保存できなくても、この読み込みの間はサーバーの鍵で投稿できる。
      }
      return fromServer;
    },
    /** 退出したとき、ルームが無くなったときに呼ぶ。 */
    forget: (roomId: string): void => {
      try {
        storage.removeItem(storageKey(roomId));
      } catch {
        // 消せなくても、次に参加するときの `pin` には影響しない鍵が残るだけ。
      }
    },
  };
};

/** `localStorage` そのものに触れるだけで例外になる環境があるので、使うときに初めて触る。 */
const lazyLocalStorage: KeyStorage = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: (key) => localStorage.removeItem(key),
};

export const roomKeys = createRoomKeyStore(lazyLocalStorage);
