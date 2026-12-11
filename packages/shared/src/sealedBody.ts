import type * as v from "valibot";
import { MAX_COMMENT_BODY_CHARS } from "./constants";

/**
 * コメント本文の封 (設計書 4.7)。ホストアプリの公開鍵あてに本文を暗号化し、サーバーは平文を持たない。
 * ECDH P-256 → HKDF-SHA-256 → AES-256-GCM。X25519 でなく P-256 なのは、古い端末のブラウザの WebCrypto が
 * X25519 に対応していないため。ブラウザ、Electron の main、vitest のどれでも同じ実装が動く。
 */

/** 非圧縮形式の P-256 公開鍵のバイト数 (0x04 ‖ X 32 ‖ Y 32)。 */
export const PUBLIC_KEY_BYTES = 65;
const UNCOMPRESSED_POINT_PREFIX = 0x04;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MAX_UTF8_BYTES_PER_CODE_POINT = 4;
const DERIVED_BITS = 256;
/** 鍵の導出に混ぜる固定の名札。別の用途と鍵が重ならないようにする。 */
const HKDF_LABEL = "gayagaya sealed comment v1";

const BASE64URL = /^[A-Za-z0-9_-]*$/;
/** base64url の 4 文字は 3 バイト。余り 1 文字だけは、どのバイト列からもできない。 */
const BASE64_IMPOSSIBLE_REMAINDER = 1;

const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;

/** 本文が 1 バイトのときの、封をした後のバイト数 (一時公開鍵 ‖ nonce ‖ 暗号文 + タグ)。 */
const MIN_SEALED_BYTES = PUBLIC_KEY_BYTES + NONCE_BYTES + 1 + TAG_BYTES;
/** 本文が上限のコードポイント数で、すべて 4 バイトのときの、封をした後のバイト数。 */
const MAX_SEALED_BYTES =
  PUBLIC_KEY_BYTES +
  NONCE_BYTES +
  MAX_COMMENT_BODY_CHARS * MAX_UTF8_BYTES_PER_CODE_POINT +
  TAG_BYTES;

/** バイト列を base64url (パディングなし) にしたときの長さ。 */
const base64UrlLength = (bytes: number): number => Math.ceil((bytes * 4) / 3);

export const MIN_SEALED_BODY_LENGTH = base64UrlLength(MIN_SEALED_BYTES);
export const MAX_SEALED_BODY_LENGTH = base64UrlLength(MAX_SEALED_BYTES);

/** 封をした本文。平文の `string` を代入するとコンパイルが落ちるので、封を作る `seal` と検証するスキーマの出力だけがこの型になる。 */
export type SealedBody = string & v.Brand<"SealedBody">;

export const encodeBase64Url = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
};

/** 外から来た文字列なので、base64url でなければ例外でなく null を返す。 */
export const decodeBase64Url = (value: string): Uint8Array<ArrayBuffer> | null => {
  if (!BASE64URL.test(value) || value.length % 4 === BASE64_IMPOSSIBLE_REMAINDER) return null;
  const padded = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "="));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
};

/** 公開鍵の形 (65 バイト、先頭が 0x04) を確かめる。曲線上の点かどうかは、鍵を読み込むときに WebCrypto が確かめる。 */
export const isPublicKeyShape = (bytes: Uint8Array): boolean =>
  bytes.length === PUBLIC_KEY_BYTES && bytes[0] === UNCOMPRESSED_POINT_PREFIX;

/** WebCrypto が使えるか。HTTPS でも localhost でもないページでは `crypto.subtle` が無い。 */
export const canSeal = (): boolean =>
  typeof crypto !== "undefined" && typeof crypto.subtle !== "undefined";

export type RoomKeyPair = Readonly<{
  /** 生の公開鍵 (65 バイト)。サーバーに渡す。 */
  publicKey: Uint8Array<ArrayBuffer>;
  /** PKCS8 の秘密鍵。保存するためにここで 1 度だけ書き出す。保存したら捨て、使うときは `importPrivateKey` で読み込む。 */
  privateKeyPkcs8: Uint8Array<ArrayBuffer>;
}>;

/** ホストアプリがルームを作るときに 1 度だけ呼ぶ。 */
export const generateRoomKeyPair = async (): Promise<RoomKeyPair> => {
  const pair = await crypto.subtle.generateKey(ECDH, true, ["deriveBits"]);
  return {
    publicKey: new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
    privateKeyPkcs8: new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey)),
  };
};

/** 書き出せない形で読み込む。以後この鍵は、使えても取り出せない。 */
export const importPrivateKey = (pkcs8: Uint8Array<ArrayBuffer>): Promise<CryptoKey> =>
  crypto.subtle.importKey("pkcs8", pkcs8, ECDH, false, ["deriveBits"]);

const concat = (...parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/**
 * 共有の秘密から AES 鍵を導く。info にルーム ID と両方の公開鍵を入れ、
 * 別のルームや別の鍵の組で作った封は、同じ秘密でも開かないようにする。
 */
const deriveAesKey = async (
  privateKey: CryptoKey,
  peerPublicKey: Uint8Array<ArrayBuffer>,
  ephemeralPublicKey: Uint8Array,
  recipientPublicKey: Uint8Array,
  roomId: string,
  usage: "encrypt" | "decrypt",
): Promise<CryptoKey> => {
  const peer = await crypto.subtle.importKey("raw", peerPublicKey, ECDH, false, []);
  const secret = await crypto.subtle.deriveBits(
    { name: "ECDH", public: peer },
    privateKey,
    DERIVED_BITS,
  );
  const material = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  const info = concat(
    encoder.encode(`${HKDF_LABEL}\0${roomId}\0`),
    ephemeralPublicKey,
    recipientPublicKey,
  );
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info },
    material,
    { name: "AES-GCM", length: DERIVED_BITS },
    false,
    [usage],
  );
};

/**
 * 本文を、受け取る人の公開鍵あてに封をして base64url にする。
 * 失敗の理由 (鍵の中身など) は外に出さない。
 */
export const seal = async (
  plaintext: string,
  recipientPublicKey: Uint8Array<ArrayBuffer>,
  roomId: string,
): Promise<SealedBody> => {
  try {
    const ephemeral = await crypto.subtle.generateKey(ECDH, false, ["deriveBits"]);
    const ephemeralPublicKey = new Uint8Array(
      await crypto.subtle.exportKey("raw", ephemeral.publicKey),
    );
    const key = await deriveAesKey(
      ephemeral.privateKey,
      recipientPublicKey,
      ephemeralPublicKey,
      recipientPublicKey,
      roomId,
      "encrypt",
    );
    const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
    const ciphertext = new Uint8Array(
      await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, encoder.encode(plaintext)),
    );
    return encodeBase64Url(concat(ephemeralPublicKey, nonce, ciphertext)) as SealedBody;
  } catch {
    throw new Error("Couldn't seal the comment.");
  }
};

export type OpenResult = Readonly<{ ok: true; plaintext: string } | { ok: false }>;

const FAILED: OpenResult = { ok: false };

/**
 * `seal` の逆。壊れた入力、書き換え、別のルーム、別の鍵のどれでも、投げずに `{ ok: false }` を返す。
 * 失敗の理由は区別しない (どれも本文は読めないので、呼び出し側が分けてもできることが無い)。
 */
export const open = async (
  sealed: string,
  privateKey: CryptoKey,
  recipientPublicKey: Uint8Array<ArrayBuffer>,
  roomId: string,
): Promise<OpenResult> => {
  const bytes = decodeBase64Url(sealed);
  if (bytes === null || bytes.length < MIN_SEALED_BYTES) return FAILED;
  const ephemeralPublicKey = bytes.slice(0, PUBLIC_KEY_BYTES);
  const nonce = bytes.slice(PUBLIC_KEY_BYTES, PUBLIC_KEY_BYTES + NONCE_BYTES);
  const ciphertext = bytes.slice(PUBLIC_KEY_BYTES + NONCE_BYTES);
  try {
    const key = await deriveAesKey(
      privateKey,
      ephemeralPublicKey,
      ephemeralPublicKey,
      recipientPublicKey,
      roomId,
      "decrypt",
    );
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, ciphertext);
    return { ok: true, plaintext: decoder.decode(plain) };
  } catch {
    return FAILED;
  }
};
