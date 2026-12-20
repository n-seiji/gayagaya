/** 利用者にそのまま見せてよいメッセージ (端末の言語の文) を持つエラー。それ以外のエラーは詳細をログにだけ残す。 */
export class UserFacingError extends Error {}
