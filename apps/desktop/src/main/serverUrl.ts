/** パッケージ前 (`electron-forge start`) の既定の接続先。サーバーの開発ポートと同じ。 */
export const DEV_SERVER_ORIGIN = "http://localhost:5180";

const MISSING_MESSAGE = "接続先が設定されていません。GAYA_SERVER_URL を指定してビルドしてください";
const INVALID_MESSAGE =
  "GAYA_SERVER_URL が正しくありません。http(s) の URL (例: https://gaya.example.workers.dev) を指定してビルドしてください";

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
  return origin ? { ok: true, origin } : { ok: false, message: INVALID_MESSAGE };
};
