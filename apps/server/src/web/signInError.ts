import { isGoogleSignInError, type GoogleSignInError } from "@gayagaya/shared";

const ERROR_PARAM = "error";

/** Google ログインから戻ったときの `?error=<コード>`。知っているコードだけを返す (文は自分で持つ)。 */
export const signInErrorFromSearch = (search: string): GoogleSignInError | null => {
  const code = new URLSearchParams(search).get(ERROR_PARAM);
  return isGoogleSignInError(code) ? code : null;
};

/** 読んだ `?error=` を URL から外す。再読み込みや URL の共有で、古いエラーが残らないようにする。 */
export const clearSignInErrorFromUrl = (): void => {
  const url = new URL(window.location.href);
  url.searchParams.delete(ERROR_PARAM);
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
};
