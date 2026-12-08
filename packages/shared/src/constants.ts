/** コメント本文の最大文字数 (コードポイント単位)。 */
export const MAX_COMMENT_BODY_CHARS = 80;
/** リクエスト本文の最大バイト数。 */
export const MAX_REQUEST_BODY_BYTES = 4096;
/** 同じユーザーが投稿できる間隔 (ミリ秒)。 */
export const COMMENT_POST_INTERVAL_MS = 1000;
/** 同じユーザーがリアクションを送れる間隔 (ミリ秒)。 */
export const REACTION_POST_INTERVAL_MS = 1000;
/** 1 リクエストで送れるリアクションの合計回数。 */
export const MAX_REACTIONS_PER_REQUEST = 10;
/** WebSocket 接続時に snapshot へ入れるコメントの最大件数 (新しい順)。 */
export const SNAPSHOT_COMMENT_LIMIT = 200;
/** コメントが画面を流れる時間 (ミリ秒)。 */
export const COMMENT_FLOW_DURATION_MS = 6000;
