import {
  ROOM_CREATION_WINDOW_HOURS,
  pickLocale,
  type ApiErrorCode,
  type Direction,
  type FlowSpeed,
  type GoogleSignInError,
  type Locale,
  type ReactionId,
  type TextSize,
} from "@gayagaya/shared";

// 参加者のページに出る文言。画面ごとの文字列はここに集める。
// 日本語は英語と同じキーを全部持つ (足りないと tsc が落ちる)。ブランド名と一言 (TAGLINE)、最初の 1 通の多言語のあいさつは訳さない。
const en = {
  roomNotFound: `This room doesn't exist. Rooms disappear ${ROOM_CREATION_WINDOW_HOURS} hours after they're created.`,
  genericError: "Something went wrong. Try again.",
  /** 暗号が使えないページ (HTTPS でも localhost でもない) の行き止まり。コメントは端末の中で暗号化してから送る。 */
  encryptionUnavailable:
    "Comments are encrypted on your device before they're sent, and this page can't do that. Open it over a secure (HTTPS) connection.",
  /** サーバーが返す `code` ごとの文。サーバーは閲覧者の言語を知らないので、文はここで選ぶ。 */
  apiErrors: {
    "room-not-found": `This room doesn't exist. Rooms disappear ${ROOM_CREATION_WINDOW_HOURS} hours after they're created.`,
    "user-rate-limited": "You can post once every 3 seconds. Wait a moment.",
    "post-ip-limited": "Too many posts from this network. Wait a few seconds.",
    "join-ip-limited": "Too many people joined from this network. Wait a minute.",
    "sign-in-required":
      "Sign in with Google first. If you already did, it may have expired: reload this page.",
    "not-joined": "Join the room first.",
    "invalid-request": "Check what you entered, then try again.",
    "service-busy": "Today's limit has been reached. Try again tomorrow.",
    // 参加ページが見ない code (ルームの作成、Google の設定) は持たない。無ければ汎用文になる。
  } as Partial<Record<ApiErrorCode, string>>,
  commentLength: (max: number): string => `Use 1–${max} characters.`,
  commentChars: "That comment has characters that can't be used.",

  landingNote:
    "Hosts create rooms in the gayagaya desktop app. Join with the link or QR code the host shows.",

  nicknameLabel: "Nickname",
  joinLabel: "Join",

  signInLabel: "Sign in with Google",
  signInNote:
    "This room is only for people signed in with Google. We don't keep your email address.",
  signInErrors: {
    denied: "Sign-in was cancelled. Try again when you're ready.",
    domain: "This room is only open to certain email domains. Try a different Google account.",
    unverified: "That Google account's email isn't verified. Try a different account.",
    limited: "Too many sign-ins from this network. Wait a minute, then try again.",
    failed: "Couldn't sign you in. Try again.",
    expired: "That sign-in expired. Open the room link again.",
  } satisfies Record<GoogleSignInError, string>,

  /** 入口の署名を触ると騒がしくなる隠し演出のボタン名。読み上げにだけ出る。 */
  eggLabel: "Make some noise",

  leaveLabel: "Leave",

  formTitle: "Send a comment",
  submitLabel: "Send",
  sentLabel: "Sent",
  nudgeLabel: "Tap to send",
  firstLine: (name: string): string => `${name} has entered the chat`,
  superchatGroupLabel: "Tip",
  superchatNoneLabel: "None",
  commentPlaceholder: "Type a comment",
  commentAriaLabel: "Comment",
  charsLeft: (left: number): string => `${left} left`,

  settingsTitle: "Flow settings",
  directionGroupLabel: "Direction",
  speedGroupLabel: "Speed",
  sizeGroupLabel: "Size",
  settingsNote: "Your direction, speed, and size are remembered for next time.",
  /** 読み上げ用の向きの名前。画面には出さない。 */
  directionAria: {
    rtl: "Flows right to left",
    ltr: "Flows left to right",
    ttb: "Flows top to bottom",
    btt: "Flows bottom to top",
    "tl-br": "Flows top left to bottom right",
    "tr-bl": "Flows top right to bottom left",
    "bl-tr": "Flows bottom left to top right",
    "br-tl": "Flows bottom right to top left",
  } satisfies Record<Direction, string>,
  speedLabels: {
    slow: "Slow",
    normal: "Normal",
    fast: "Fast",
    ultrafast: "Ultrafast",
  } satisfies Record<FlowSpeed, string>,
  sizeLabels: {
    small: "Small",
    medium: "Medium",
    large: "Large",
  } satisfies Record<TextSize, string>,

  reactionFullHint: "Slow down, wait a moment",
  /** 読み上げ用のリアクションの名前。 */
  reactionMeanings: {
    clap: "Clap",
    laugh: "Laugh",
    party: "Celebrate",
    heart: "Love",
    wow: "Wow",
    thumbsup: "Agree",
    rocket: "Rocket",
    ambulance: "Ambulance",
    police: "Police car",
    racecar: "Sports car",
    crab: "Crab",
  } satisfies Record<ReactionId, string>,

  quizTitle: "Quiz time",
  quizPickHint: "Pick an answer. The question is on the big screen.",
  quizChangeHint: "Tap another letter to change your answer until time runs out.",
  quizTimesUp: "Time's up. Waiting for the result…",
  quizOffline: "Reconnecting… your answer can't be sent right now.",
  quizCorrect: "Correct!",
  quizDismiss: "Close",
  quizAnswerLabel: (letter: string): string => `Answer ${letter}`,
  quizPicked: (letter: string): string => `You picked ${letter}`,
  quizAnswerWas: (letter: string): string => `The answer was ${letter}`,
  quizRank: (rank: number): string => `You're #${rank}`,
  quizStreak: (streak: number): string => `${streak} in a row`,
  quizSeconds: (seconds: number): string => `${seconds}s`,
};

export type Texts = typeof en;

const ja: Texts = {
  roomNotFound: `このルームはありません。ルームは作成から ${ROOM_CREATION_WINDOW_HOURS} 時間で消えます。`,
  genericError: "問題が起きました。もう一度お試しください。",
  encryptionUnavailable:
    "コメントは送る前に端末の中で暗号化しますが、このページでは暗号化できません。安全な (HTTPS の) 接続で開き直してください。",
  apiErrors: {
    "room-not-found": `このルームはありません。ルームは作成から ${ROOM_CREATION_WINDOW_HOURS} 時間で消えます。`,
    "user-rate-limited": "投稿は 3 秒に 1 回までです。少し待ってください。",
    "post-ip-limited": "このネットワークからの投稿が多すぎます。数秒待ってください。",
    "join-ip-limited": "このネットワークから参加した人が多すぎます。1 分ほど待ってください。",
    "sign-in-required":
      "先に Google でログインしてください。ログイン済みなら期限切れかもしれません。このページを読み込み直してください。",
    "not-joined": "先にルームに参加してください。",
    "invalid-request": "入力を確かめて、もう一度お試しください。",
    "service-busy": "今日の上限に達しました。明日もう一度お試しください。",
  },
  commentLength: (max) => `1〜${max} 文字で入力してください。`,
  commentChars: "使えない文字が含まれています。",

  landingNote:
    "ルームはデスクトップアプリの gayagaya で作ります。ホストが見せるリンクか QR コードから参加してください。",

  nicknameLabel: "ニックネーム",
  joinLabel: "参加",

  signInLabel: "Google でログイン",
  signInNote: "このルームは Google でログインした人だけが入れます。メールアドレスは保存しません。",
  signInErrors: {
    denied: "ログインが取り消されました。準備ができたらもう一度お試しください。",
    domain:
      "このルームに入れるのは、特定のメールドメインの人だけです。別の Google アカウントでお試しください。",
    unverified:
      "その Google アカウントのメールアドレスは確認されていません。別のアカウントでお試しください。",
    limited: "このネットワークからのログインが多すぎます。1 分ほど待ってからお試しください。",
    failed: "ログインできませんでした。もう一度お試しください。",
    expired: "ログインの有効期限が切れました。ルームのリンクを開き直してください。",
  },

  eggLabel: "にぎやかにする",

  leaveLabel: "退出",

  formTitle: "コメントを送る",
  submitLabel: "送る",
  sentLabel: "送信済み",
  nudgeLabel: "タップして送る",
  firstLine: (name) => `${name}参戦！`,
  superchatGroupLabel: "スパチャ",
  superchatNoneLabel: "なし",
  commentPlaceholder: "コメントを入力",
  commentAriaLabel: "コメント",
  charsLeft: (left) => `残り ${left}`,

  settingsTitle: "流れ方の設定",
  directionGroupLabel: "向き",
  speedGroupLabel: "速さ",
  sizeGroupLabel: "大きさ",
  settingsNote: "選んだ向き・速さ・大きさは、次回も使われます。",
  directionAria: {
    rtl: "右から左へ流れる",
    ltr: "左から右へ流れる",
    ttb: "上から下へ流れる",
    btt: "下から上へ流れる",
    "tl-br": "左上から右下へ流れる",
    "tr-bl": "右上から左下へ流れる",
    "bl-tr": "左下から右上へ流れる",
    "br-tl": "右下から左上へ流れる",
  },
  speedLabels: {
    slow: "ゆっくり",
    normal: "ふつう",
    fast: "速い",
    ultrafast: "超高速",
  },
  sizeLabels: {
    small: "小さい",
    medium: "標準",
    large: "大きい",
  },

  reactionFullHint: "押しすぎです。少し待ってください",
  reactionMeanings: {
    clap: "拍手",
    laugh: "笑い",
    party: "お祝い",
    heart: "好き",
    wow: "おどろき",
    thumbsup: "賛成",
    rocket: "ロケット",
    ambulance: "救急車",
    police: "パトカー",
    racecar: "スポーツカー",
    crab: "カニ",
  },

  quizTitle: "クイズ",
  quizPickHint: "答えを選んでください。問題は大きな画面に出ています。",
  quizChangeHint: "時間切れまで、ほかの文字を押すと答えを変えられます。",
  quizTimesUp: "時間切れです。結果を待っています…",
  quizOffline: "再接続中です。今は答えを送れません。",
  quizCorrect: "正解！",
  quizDismiss: "閉じる",
  quizAnswerLabel: (letter) => `答え ${letter}`,
  quizPicked: (letter) => `${letter} を選びました`,
  quizAnswerWas: (letter) => `答えは ${letter} でした`,
  quizRank: (rank) => `${rank} 位`,
  quizStreak: (streak) => `${streak} 連続`,
  quizSeconds: (seconds) => `${seconds} 秒`,
};

export const dictionaries: Readonly<Record<Locale, Texts>> = { en, ja };

/** 端末の言語の並びから、使う辞書を選ぶ。 */
export const textsFor = (languages: readonly string[]): Texts =>
  dictionaries[pickLocale(languages)];

// workerd (テスト) の navigator には languages が無いので、無ければ英語にする。
const languages: readonly string[] = navigator.languages ?? [];
export const locale: Locale = pickLocale(languages);
/** このページで使う辞書。読み込み時に 1 度だけ決める。 */
export const t: Texts = dictionaries[locale];
