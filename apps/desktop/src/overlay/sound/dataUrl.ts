const BASE64_MARKER = ";base64,";

/** `data:*;base64,...` を、メモリの上でバイト列に戻す。ネットワークを使わないので、`file://` でも動く。 */
export const dataUrlToArrayBuffer = (dataUrl: string): ArrayBuffer => {
  const marker = dataUrl.startsWith("data:") ? dataUrl.indexOf(BASE64_MARKER) : -1;
  if (marker < 0) throw new Error("Expected a base64 data URL.");
  const binary = atob(dataUrl.slice(marker + BASE64_MARKER.length));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
};
