import * as v from "valibot";
import { decodeBase64Url, isPublicKeyShape } from "./sealedBody";

const INVALID_MESSAGE = "The public key isn't valid.";

/** ホストアプリの公開鍵。base64url の非圧縮 P-256 の点 (65 バイト、先頭 0x04)。 */
export const publicKeySchema = v.pipe(
  v.string(INVALID_MESSAGE),
  v.check((value) => {
    const bytes = decodeBase64Url(value);
    return bytes !== null && isPublicKeyShape(bytes);
  }, INVALID_MESSAGE),
);
