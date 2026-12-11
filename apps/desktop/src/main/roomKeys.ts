import {
  decodeBase64Url,
  encodeBase64Url,
  generateRoomKeyPair,
  importPrivateKey,
  isPublicKeyShape,
} from "@gayagaya/shared";

/**
 * ルームの鍵。main プロセスの中だけで持ち、renderer・IPC・書き出し・ログには渡さない (ホストの鍵と同じ決まり)。
 * 秘密鍵は書き出せない形で読み込んであり、使えても取り出せない。
 */
export type RoomKeys = Readonly<{
  publicKey: Uint8Array<ArrayBuffer>;
  privateKey: CryptoKey;
}>;

/** 保存する形。秘密鍵は PKCS8 の base64 で、`roomStore` が safeStorage で暗号化してから書く。 */
export type StoredKeys = Readonly<{
  /** base64url。サーバーにも渡す値なので秘密ではない。 */
  publicKey: string;
  privateKey: string;
}>;

const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");

/** 保存した鍵を読み込む。壊れていれば例外 (鍵の中身は載せない)。 */
export const restoreRoomKeys = async (stored: StoredKeys): Promise<RoomKeys> => {
  const publicKey = decodeBase64Url(stored.publicKey);
  if (publicKey === null || !isPublicKeyShape(publicKey)) {
    throw new Error("The saved room key is damaged.");
  }
  const privateKey = await importPrivateKey(
    new Uint8Array(Buffer.from(stored.privateKey, "base64")),
  );
  return { publicKey, privateKey };
};

/** ルームを作るときに 1 度だけ呼ぶ。使う鍵と、保存する形を返す。 */
export const createRoomKeys = async (): Promise<
  Readonly<{ keys: RoomKeys; stored: StoredKeys }>
> => {
  const pair = await generateRoomKeyPair();
  const stored = {
    publicKey: encodeBase64Url(pair.publicKey),
    privateKey: toBase64(pair.privateKeyPkcs8),
  };
  return { keys: await restoreRoomKeys(stored), stored };
};
