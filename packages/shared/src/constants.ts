/** コメント本文の最大文字数 (コードポイント単位)。 */
export const MAX_COMMENT_BODY_CHARS = 140;
/** リクエスト本文の最大バイト数。 */
export const MAX_REQUEST_BODY_BYTES = 4096;
/** 同じユーザーが投稿できる間隔 (ミリ秒)。 */
export const COMMENT_POST_INTERVAL_MS = 1000;
/** 同じユーザーがリアクションを送れる間隔 (ミリ秒)。 */
export const REACTION_POST_INTERVAL_MS = 1000;
/** 1 リクエストで送れるリアクションの合計回数。 */
export const MAX_REACTIONS_PER_REQUEST = 10;
/** ニックネームの最大文字数 (コードポイント単位)。 */
export const NICKNAME_MAX_CHARS = 20;
/** ルームが作成から消えるまでの時間 (ミリ秒)。クラウドに残す時間を短くするため 24 時間で固定する。 */
export const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
// IP ごとの上限 (設計書 4.4、4.6)。IP は Cloudflare の `CF-Connecting-IP` から取る。
// 同じ Wi-Fi の人は同じ IP になるので、1 人ぶんの上限より高い予算にしてある。

/** ルームを数える時間の窓 (時間)。 */
export const ROOM_CREATION_WINDOW_HOURS = 24;
/** ルームの作成を数える時間の窓 (ミリ秒)。ルームの寿命と同じ長さだが、別の決まりなので別の定数にする。 */
export const ROOM_CREATION_WINDOW_MS = ROOM_CREATION_WINDOW_HOURS * 60 * 60 * 1000;
/** 同じ IP がルームの窓の間に作れるルームの数。無料枠を 1 台のマシンで使い切られないための上限。 */
export const ROOM_CREATIONS_PER_IP = 3;
/** ルームを作れなかったときの利用者向けの文 (429)。 */
export const ROOM_CREATION_LIMIT_MESSAGE = `ルームを作れるのは ${ROOM_CREATION_WINDOW_HOURS} 時間に ${ROOM_CREATIONS_PER_IP} つまでです`;

/** IP ごとの投稿とリアクションを数える時間の窓 (ミリ秒)。 */
export const IP_POST_WINDOW_MS = 10_000;
/**
 * 同じ IP が 1 つのルームで 10 秒に送れるコメントの数。
 * 1 人の上限 (1 秒に 1 件) の 4 倍。同じ Wi-Fi の 50 人が 15 秒に 1 件ずつ投稿すると 10 秒に約 33 件で、これは通す。
 * スクリプトが 1 秒に 10 件 (10 秒に 100 件) 送れば止まる。
 */
export const COMMENTS_PER_IP_PER_10S = 40;
/**
 * 同じ IP が 1 つのルームで 10 秒に送れるリアクションのリクエスト数。
 * 投稿ページは連打中の 1 人につき 1 秒に 1 リクエストを送るので、同じ Wi-Fi の 30 人が連打し続けても 10 秒に 300 件。
 * 参加の上限 (1 分に 60 人) で作れる ID を使って 1 台が送れる量も、この数で頭打ちにする。
 */
export const REACTION_REQUESTS_PER_IP_PER_10S = 300;

/** 参加の回数を数える時間の窓 (ミリ秒)。 */
export const IP_JOIN_WINDOW_MS = 60_000;
/**
 * 同じ IP が 1 つのルームに 1 分に参加できる回数。参加のたびに新しい ID ができるので、作り直しで 1 人の上限を避けられないようにする。
 * 同じ Wi-Fi の 50 人が会場で一斉に QR を読んでも通るよう、50 人より多くした。
 */
export const JOINS_PER_IP_PER_MINUTE = 60;

/** ホストアプリが受け取り確認 (ack) をするまでルームに預かるコメントの最大件数。超えたら古い順に捨てる。 */
export const MAX_QUEUED_COMMENTS = 2000;
/**
 * 投稿ページで選べるコメントの流れる速度。3 つだけ置き、自動では変えない (設計書 4.4)。
 */
export const FLOW_SPEEDS = {
  slow: { label: "🐢 亀", durationMs: 9000 },
  normal: { label: "🐇 うさぎ", durationMs: 6000 },
  fast: { label: "🐆 豹", durationMs: 4000 },
} as const;

/** 投稿ページで選ぶコメントの流れる速度。 */
export type FlowSpeed = keyof typeof FLOW_SPEEDS;

/** 初回起動時と不正な値を読み込んだときの速度。 */
export const DEFAULT_FLOW_SPEED: FlowSpeed = "normal";

/** 選んだ速度でコメントが画面を流れる時間 (ミリ秒)。 */
export const flowDurationMs = (speed: FlowSpeed): number => FLOW_SPEEDS[speed].durationMs;

/** 投稿入力と localStorage の境界で、速度が選択肢のどれかを確かめる。 */
export const isFlowSpeed = (value: unknown): value is FlowSpeed =>
  typeof value === "string" && Object.hasOwn(FLOW_SPEEDS, value);
/** 高額スパチャとして画面上部に表示する最低金額 (ｶﾞﾔ、設計書 8.6)。 */
export const HIGH_SUPERCHAT_MIN_AMOUNT_GAYA = 5000;
/** 画面上部の高額スパチャ表示を出す時間 (ミリ秒、設計書 8.6)。 */
export const HIGH_SUPERCHAT_DISPLAY_MS = 5000;
/** 紙吹雪を足すスパチャの最低金額 (ｶﾞﾔ、設計書 8.6)。 */
export const SUPERCHAT_CONFETTI_MIN_AMOUNT_GAYA = 10000;
/** 合計金額の節目の刻み (ｶﾞﾔ、設計書 8.6)。合計が節目を厳密に超えたときに祝う。 */
export const SUPERCHAT_TOTAL_MILESTONE_STEP_GAYA = 10000;
/** 合計の節目の表示を出す時間 (ミリ秒、設計書 8.6)。 */
export const SUPERCHAT_TOTAL_MILESTONE_DISPLAY_MS = 3000;

// 弾幕と盛り上がり (設計書 8.7)。表示だけの演出で、サーバーは変えない。

/** 同じ文面が重なったと数える時間の窓 (ミリ秒)。 */
export const BARRAGE_WINDOW_MS = 10_000;
/** 同じ文面に付く残像 (小さい複製) の最大数。 */
export const BARRAGE_MAX_ECHOES = 4;
/** 同じ文面が窓の中でこの件数に届いたら、画面を埋める弾幕にする。 */
export const BARRAGE_WALL_TRIGGER_COUNT = 4;
/** 同じ文面で次の弾幕を出せるまでの間隔 (ミリ秒)。 */
export const BARRAGE_WALL_COOLDOWN_MS = 20_000;
/** 弾幕で流す複製の数。 */
export const BARRAGE_WALL_COPIES = 24;
/** 弾幕の複製を散らして流し始める時間の幅 (ミリ秒)。 */
export const BARRAGE_WALL_SPREAD_MS = 1800;

/** 盛り上がりの得点を数える時間の窓 (ミリ秒)。 */
export const HEAT_WINDOW_MS = 10_000;
/** コメント 1 件の得点。 */
export const HEAT_COMMENT_WEIGHT = 1;
/** リアクション 1 回の得点。連打されやすいのでコメントより小さくする。 */
export const HEAT_REACTION_WEIGHT = 0.2;
/** この得点以上で FEVER に入る。 */
export const FEVER_ON_SCORE = 15;
/** この得点を下回ったら FEVER を終える。入る値より低くして、境目での点滅を防ぐ。 */
export const FEVER_OFF_SCORE = 8;
