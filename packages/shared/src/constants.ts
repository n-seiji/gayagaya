/** プロダクトの一言。参加ページと操作窓の空の画面に出す。 */
export const TAGLINE = "It's definitely gonna be a blast.";
/** コメント本文の最大文字数 (コードポイント単位)。 */
export const MAX_COMMENT_BODY_CHARS = 140;
/** リクエスト本文の最大バイト数。 */
export const MAX_REQUEST_BODY_BYTES = 4096;
/** 同じユーザーが投稿できる間隔 (ミリ秒)。 */
export const COMMENT_POST_INTERVAL_MS = 1000;
/** 投稿ページが、押されたリアクションをまとめて送る間隔 (ミリ秒)。 */
export const REACTION_SEND_INTERVAL_MS = 1000;
/**
 * サーバーが同じユーザーのリアクションを受け付ける最小の間隔 (ミリ秒)。
 * 送信の間隔 (`REACTION_SEND_INTERVAL_MS`) より十分に短くしてある。同じ 1 秒にすると、タイマーや回線のゆらぎで
 * 1 秒より早く着いたメッセージが捨てられる。まとめた分は取り出し済みで再送もしないので、その分のリアクションは失われる。
 * 半分にすれば、±500 ミリ秒のゆらぎまで通る。1 人が 1 秒に受け付けられるのは多くて 2 通。
 */
export const REACTION_MIN_ACCEPT_INTERVAL_MS = 500;
/** 1 リクエストで送れるリアクションの合計回数。 */
export const MAX_REACTIONS_PER_REQUEST = 10;
/** ニックネームの最大文字数 (コードポイント単位)。 */
export const NICKNAME_MAX_CHARS = 20;
/** Google ログインのルームに付けられる許可ドメインの最大数。 */
export const MAX_ALLOWED_DOMAINS = 10;
/** ドメインの最大文字数 (DNS の上限)。 */
export const MAX_DOMAIN_CHARS = 253;
/** ドメインの 1 ラベルの最大文字数 (DNS の上限)。 */
export const MAX_DOMAIN_LABEL_CHARS = 63;
/** ルームが作成から消えるまでの時間 (ミリ秒)。クラウドに残す時間を短くするため 24 時間で固定する。 */
export const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
// IP ごとの上限 (設計書 4.4、4.6)。IP は Cloudflare の `CF-Connecting-IP` から取る。
// 同じ Wi-Fi の人は同じ IP になる。100〜200 人の会場が 1 つの NAT の内側にいても通るよう、
// 1 人ぶんの上限よりずっと高い予算にしてある。

/** ルームを数える時間の窓 (時間)。 */
export const ROOM_CREATION_WINDOW_HOURS = 24;
/** 存在しない、または期限切れのルームに対する利用者向けの文 (404)。ページとサーバーで同じ文を使う。 */
export const ROOM_NOT_FOUND_MESSAGE = `This room doesn't exist. Rooms disappear ${ROOM_CREATION_WINDOW_HOURS} hours after they're created.`;
/** ルームの作成を数える時間の窓 (ミリ秒)。ルームの寿命と同じ長さだが、別の決まりなので別の定数にする。 */
export const ROOM_CREATION_WINDOW_MS = ROOM_CREATION_WINDOW_HOURS * 60 * 60 * 1000;
/** 同じ IP がルームの窓の間に作れるルームの数。無料枠を 1 台のマシンで使い切られないための上限。 */
export const ROOM_CREATIONS_PER_IP = 3;
/** ルームを作れなかったときの利用者向けの文 (429)。 */
export const ROOM_CREATION_LIMIT_MESSAGE = `You can create up to ${ROOM_CREATIONS_PER_IP} rooms per ${ROOM_CREATION_WINDOW_HOURS} hours.`;

/** IP ごとの投稿とリアクションを数える時間の窓 (ミリ秒)。 */
export const IP_POST_WINDOW_MS = 10_000;
/**
 * 同じ IP が 1 つのルームで 10 秒に送れるコメントの数。
 * 同じ Wi-Fi の 100 人が 10 秒に 1 件ずつ投稿すると 10 秒に 100 件。ここに山場の集中 (1.5 倍) を見込んで 150 件にした。
 * 1 人の上限 (1 秒に 1 件) で 200 人が一斉に送れば 2000 件になるので、スクリプトの連投は止まる。
 */
export const COMMENTS_PER_IP_PER_10S = 150;
/**
 * 同じ IP が 1 つのルームで 10 秒に送れるリアクションのメッセージ数 (参加者の WebSocket の 1 通を 1 回と数える)。
 * 投稿ページは連打中の 1 人につき 1 秒に 1 メッセージを送るので、同じ Wi-Fi の 150 人が連打し続けても 10 秒に 1500 件。
 * 参加の上限 (1 分に 300 人) で作れる ID を使って 1 台が送れる量も、この数で頭打ちにする。
 */
export const REACTION_REQUESTS_PER_IP_PER_10S = 1500;
// 名前の "REQUESTS" は HTTP で送っていた頃のまま (変えても参照が動くだけで、効果が無い)。

/** 参加の回数を数える時間の窓 (ミリ秒)。 */
export const IP_JOIN_WINDOW_MS = 60_000;
/**
 * 同じ IP が 1 つのルームに 1 分に参加できる回数。参加のたびに新しい ID ができるので、作り直しで 1 人の上限を避けられないようにする。
 * 同じ Wi-Fi の 200 人が会場で一斉に QR を読んでも通るよう、200 人に再読み込みの余裕を足して 300 回にした。
 */
export const JOINS_PER_IP_PER_MINUTE = 300;

/** 参加者の WebSocket の接続を数える時間の窓 (ミリ秒)。 */
export const IP_CONNECT_WINDOW_MS = 60_000;
/**
 * 同じ IP が 1 つのルームに 1 分につなぎにいける回数 (通した接続だけを数える。断った試みは数えない)。接続のたびに Worker と Durable Object の
 * リクエストを 1 つずつ使うので、再接続の繰り返しで無料枠を食わせない上限になる。
 * 同じ Wi-Fi の 200 人が一斉に開き、回線の瞬断でもう 1 回ずつつなぎ直しても通るよう、200 人 × 2 回の 400 回にした。
 * 参加の上限 (300) より高いのは、1 人が参加 1 回でも、切れるたびに何度もつなぐため。
 */
export const PARTICIPANT_CONNECTS_PER_IP_PER_MINUTE = 400;
/** 参加者の WebSocket が、ユーザーごとの間隔で断られた回数を数える時間の窓 (ミリ秒)。 */
export const PARTICIPANT_REJECTION_WINDOW_MS = 10_000;
/**
 * この窓の中で、ユーザーごとの間隔で断られた回数がここに届いたら、その接続を閉じる (1008)。
 * 正しく動くページは 1 秒に 1 通で、受け付けは 1 秒に 2 通までなので、ほぼ断られない。
 * 20 回は、ゆらぎや再接続の直後のまとめ送りで数回断られても閉じず、1 秒に何百通も送る接続だけを止める値。
 * IP の予算で断られた分は数えない (同じ Wi-Fi の人が閉じられないように)。
 * 閉じないと、受信 20 通ごとに Durable Object のリクエスト 1 回を使うので、連投で無料枠 (1 日 10 万) を使い切られる。
 */
export const PARTICIPANT_REJECTIONS_BEFORE_CLOSE = 20;
/** 参加者がサーバーへ送る WebSocket メッセージの最大文字数。リアクション 1 通 (11 種類すべてを含めても 200 文字ほど) より十分に大きく、超えたら閉じる。 */
export const MAX_PARTICIPANT_MESSAGE_CHARS = 1024;
/** 同じ人が別の接続を開いたので、古い方を閉じるときの WebSocket の close code (4000 番台はアプリが決められる)。ページはこれを受けたら再接続しない。 */
export const PARTICIPANT_SOCKET_REPLACED_CLOSE_CODE = 4001;

/** Google ログインの開始と完了を数える時間の窓 (ミリ秒)。 */
export const IP_SIGN_IN_WINDOW_MS = 60_000;
/**
 * 同じ IP が 1 つのルームで 1 分に Google ログインを始められる回数。参加の上限 (300 人) と同じ考えで、
 * 会場の 200 人が一斉に押しても通り、再試行の余裕を足した。参加の予算とは別に数える (1 人が 3 つの上限を食わない)。
 */
export const SIGN_IN_STARTS_PER_IP_PER_MINUTE = 300;
/** 同じ IP が 1 つのルームで 1 分に Google ログインを完了 (callback) できる回数。開始と同じ数で、別に数える。 */
export const SIGN_IN_CALLBACKS_PER_IP_PER_MINUTE = 300;

/** ホストアプリが受け取り確認 (ack) をするまでルームに預かるコメントの最大件数。超えたら古い順に捨てる。 */
export const MAX_QUEUED_COMMENTS = 2000;
/**
 * 投稿ページで選べるコメントの流れる速度。4 つだけ置き、自動では変えない (設計書 4.4)。
 * ultrafast は 0.8 秒で画面を横切り、読ませるつもりのない速さ (笑うための選択肢)。
 */
export const FLOW_SPEEDS = {
  slow: { durationMs: 9000 },
  normal: { durationMs: 6000 },
  fast: { durationMs: 4000 },
  ultrafast: { durationMs: 800 },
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

/**
 * 投稿ページで選べるコメントの文字の大きさ (設計書 4.9)。投稿者がコメントごとに選ぶ。
 * 大きさそのもの (文字数で決まる大きさに掛ける倍率) は、画面に流すホストのアプリが決める。
 */
export const TEXT_SIZES = ["small", "medium", "large"] as const;

/** 投稿ページで選ぶコメントの文字の大きさ。 */
export type TextSize = (typeof TEXT_SIZES)[number];

/** 初回起動時と不正な値を読み込んだとき、大きさを送らない古い投稿ページと古いサーバーのコメントの大きさ。今までの見た目と同じ。 */
export const DEFAULT_TEXT_SIZE: TextSize = "medium";

/** 投稿入力と localStorage の境界で、大きさが選択肢のどれかを確かめる。 */
export const isTextSize = (value: unknown): value is TextSize =>
  typeof value === "string" && (TEXT_SIZES as readonly string[]).includes(value);
/** 高額スパチャとして画面上部に表示する最低金額 (設計書 8.6)。 */
export const HIGH_SUPERCHAT_MIN_AMOUNT = 5000;
/** 画面上部の高額スパチャ表示を出す時間 (ミリ秒、設計書 8.6)。 */
export const HIGH_SUPERCHAT_DISPLAY_MS = 5000;
/** 紙吹雪を足すスパチャの最低金額 (設計書 8.6)。 */
export const SUPERCHAT_CONFETTI_MIN_AMOUNT = 10000;
/** 合計金額の節目の刻み (設計書 8.6)。合計が節目を厳密に超えたときに祝う。 */
export const SUPERCHAT_TOTAL_MILESTONE_STEP = 10000;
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
/**
 * ホストのアプリが生存確認に送る文字列と、サーバーが返す文字列。
 * サーバーは `setWebSocketAutoResponse` で答えるので、Durable Object は起きない。
 * JSON ではない固定の文字列にしてあり、受け取った側は `ServerEvent` として読まずに先に見分ける。
 */
export const WS_PING = "ping";
export const WS_PONG = "pong";
