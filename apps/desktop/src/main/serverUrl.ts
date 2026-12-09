/** パッケージ前 (`electron-forge start`) の既定の接続先。サーバーの開発ポートと同じ。 */
const DEV_SERVER_ORIGIN = "http://localhost:5180";

const MISSING_MESSAGE = "No server is set. Build the app with GAYAGAYA_SERVER_URL set.";
const INVALID_MESSAGE =
  "GAYAGAYA_SERVER_URL is not valid. Use an http(s) URL such as https://gayagaya.example.workers.dev and rebuild.";
const INSECURE_MESSAGE =
  "GAYAGAYA_SERVER_URL must start with https://. With http the host key is sent unencrypted. Only http://localhost works, and only during development.";
/** 開発中に限って http を許す、自分の Mac を指すホスト名。 */
const LOCAL_HOSTNAMES: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

export type ServerUrlResolution = Readonly<
  { ok: true; origin: string } | { ok: false; message: string }
>;

/** 文字列が http(s) の origin (パス・クエリ・認証情報なし) ならその origin を返す。 */
const toHttpOrigin = (value: string): string | null => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const isHttp = url.protocol === "http:" || url.protocol === "https:";
  const isBare =
    (url.pathname === "/" || url.pathname === "") &&
    url.search === "" &&
    url.hash === "" &&
    url.username === "" &&
    url.password === "";
  return isHttp && isBare ? url.origin : null;
};

/** https は常に可。http は、パッケージ前の開発で自分の Mac に向けるときだけ可。 */
const isAllowedTransport = (origin: string, packaged: boolean): boolean => {
  const { protocol, hostname } = new URL(origin);
  return protocol === "https:" || (!packaged && LOCAL_HOSTNAMES.has(hostname));
};

/**
 * ビルド時に埋め込まれた接続先を、起動時に確かめて使う origin にする。
 * パッケージ後に未指定のまま既定へ落とすと、気づかず別のサーバーへつなぐので、エラーにする。
 */
export const resolveServerUrl = (
  input: Readonly<{ packaged: boolean; configured: string | undefined }>,
): ServerUrlResolution => {
  const configured = input.configured?.trim() ?? "";
  if (configured === "") {
    return input.packaged
      ? { ok: false, message: MISSING_MESSAGE }
      : { ok: true, origin: DEV_SERVER_ORIGIN };
  }
  const origin = toHttpOrigin(configured);
  if (!origin) return { ok: false, message: INVALID_MESSAGE };
  return isAllowedTransport(origin, input.packaged)
    ? { ok: true, origin }
    : { ok: false, message: INSECURE_MESSAGE };
};

/** 参加用の URL。サーバーが返した文字列は信用せず、設定した接続先と検証済みの roomId から作る。 */
export const joinUrlFor = (origin: string, roomId: string): string => `${origin}/r/${roomId}`;
