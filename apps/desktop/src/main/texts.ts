import {
  MAX_ALLOWED_DOMAINS,
  ROOM_CREATIONS_PER_IP,
  ROOM_CREATION_WINDOW_HOURS,
  pickLocale,
  type ApiErrorCode,
  type Locale,
} from "@gayagaya/shared";
import { quizImportMessages, quizInputMessages } from "../shared/quizInputTexts";

// main プロセスが操作窓に返す文言 (エラー、通知、メニュー)。使う言語は起動時に 1 度だけ決め (main.ts)、辞書をそれぞれの持ち主に渡す。
// ここは electron を読み込まない (テストと、`app` の準備前でも読めるように)。
// 日本語は英語と同じキーを全部持つ (足りないと tsc が落ちる)。
// 訳さないもの: 開発者向けの設定 (GAYAGAYA_SERVER_URL) のエラーと、ログ、内部の例外。
const en = {
  checkForUpdates: "Check for Updates…",

  trayTooltip: "Quiz controls",
  trayDisconnected: "Not connected to a room",
  trayNoQuestions: "No questions",
  trayAllAsked: "All questions asked",
  trayEndOfList: "End of the list",
  trayQuestion: (number: number, total: number): string => `Question ${number}/${total}`,
  trayNext: (question: string): string => `Next up: ${question}`,
  trayOpening: "Starting a question",
  trayOpen: "accepting answers",
  trayRevealed: "showing the answer",
  trayRanking: "Showing a ranking",
  trayStart: (excerpt: string): string => `Ask next question: ${excerpt}`,
  trayClose: "Show the answer",
  trayAdvanceIdle: "Advance the quiz",
  trayShowFinal: "Show final results",
  trayShowTippers: "Show top tippers",
  trayOpenControl: "Open Control Window",

  createFailed: "Couldn't create the room. Check that the server is reachable, then try again.",
  loadFailed: "Couldn't load the saved room. Create a new one.",
  endFailed: "Couldn't end the room. Try again.",
  commentGone: "That comment isn't in the current room's record.",
  writeFailed: "Couldn't save comments on this Mac. Check your free disk space and reopen the app.",
  encryptionUnavailable: "Can't save the room key: OS encryption isn't available here.",
  savedRoomDamaged: "The saved room data is damaged.",
  savedKeyUnreadable: "Couldn't read the saved room key.",
  unauthorized: "This room's host key doesn't match.",

  /** 新しいルームの指定がサーバーに断られたときの文。サーバーの `code` で選ぶ。 */
  createRoomErrors: {
    "room-creation-limited": `You can create up to ${ROOM_CREATIONS_PER_IP} rooms per ${ROOM_CREATION_WINDOW_HOURS} hours.`,
    "google-unavailable":
      "Google sign-in isn't set up on this server. Ask whoever runs it to add the Google credentials.",
    "invalid-request": "The room settings aren't valid.",
  } as Partial<Record<ApiErrorCode, string>>,
  roomSettingsInvalid: "The room settings aren't valid.",
  domainFormat: "Use domains like example.com.",
  domainsTooMany: `Use up to ${MAX_ALLOWED_DOMAINS} domains.`,
  domainsNeedGoogle: "Allowed domains only work with Google sign-in.",

  quizNotConnected: "Connect to the room before you start a quiz.",
  quizSendFailed: "Couldn't reach the server. Try again in a moment.",
  quizAlreadyOpen: "A quiz is already running.",
  quizOpenTooSoon: "Wait a moment before starting the next quiz.",
  quizResultsNotSent: "Couldn't send the results to phones. The connection was down.",
  quizGone: "That question no longer exists.",
  quizEditWhileOpening: "This question is being started. Try again in a moment.",
  quizListLoadFailed: "Couldn't read the saved quiz list.",
  quizListDamaged: "The saved quiz list is damaged. Fix or remove the file to continue.",
  quizInput: quizInputMessages.en,
  quizImport: quizImportMessages.en,
};

export type MainTexts = typeof en;

const ja: MainTexts = {
  checkForUpdates: "アップデートを確認…",

  trayTooltip: "クイズの操作",
  trayDisconnected: "ルームにつながっていません",
  trayNoQuestions: "問題がありません",
  trayAllAsked: "全問を出しました",
  trayEndOfList: "リストの最後です",
  trayQuestion: (number, total) => `問題 ${number}/${total}`,
  trayNext: (question) => `次は ${question}`,
  trayOpening: "出題を始めています",
  trayOpen: "回答受付中",
  trayRevealed: "正解発表中",
  trayRanking: "ランキング表示中",
  trayStart: (excerpt) => `次の問題を出す: ${excerpt}`,
  trayClose: "正解を出す",
  trayAdvanceIdle: "クイズを進める",
  trayShowFinal: "最終結果を出す",
  trayShowTippers: "金額ランキングを出す",
  trayOpenControl: "操作窓を開く",

  createFailed:
    "ルームを作れませんでした。サーバーに接続できるか確かめて、もう一度お試しください。",
  loadFailed: "保存したルームを読み込めませんでした。新しく作ってください。",
  endFailed: "ルームを終えられませんでした。もう一度お試しください。",
  commentGone: "今のルームの記録に、そのコメントがありません。",
  writeFailed:
    "この Mac にコメントを保存できませんでした。ディスクの空き容量を確かめて、アプリを開き直してください。",
  encryptionUnavailable: "ルームの鍵を保存できません。この環境では OS の暗号化が使えません。",
  savedRoomDamaged: "保存したルームのデータが壊れています。",
  savedKeyUnreadable: "保存したルームの鍵を読めませんでした。",
  unauthorized: "このルームのホストの鍵が一致しません。",

  createRoomErrors: {
    "room-creation-limited": `ルームは ${ROOM_CREATION_WINDOW_HOURS} 時間に ${ROOM_CREATIONS_PER_IP} つまで作れます。`,
    "google-unavailable":
      "このサーバーでは Google ログインが設定されていません。サーバーの運営者に、Google の認証情報を足してもらってください。",
    "invalid-request": "ルームの設定が正しくありません。",
  },
  roomSettingsInvalid: "ルームの設定が正しくありません。",
  domainFormat: "example.com のようなドメインを入れてください。",
  domainsTooMany: `ドメインは ${MAX_ALLOWED_DOMAINS} 個までです。`,
  domainsNeedGoogle: "許可ドメインは Google ログインのときだけ使えます。",

  quizNotConnected: "出題を始める前に、ルームにつないでください。",
  quizSendFailed: "サーバーに届きませんでした。しばらくしてからもう一度お試しください。",
  quizAlreadyOpen: "出題中のクイズがあります。",
  quizOpenTooSoon: "少し待ってから、次の出題を始めてください。",
  quizResultsNotSent: "結果をスマホに送れませんでした。接続が切れていました。",
  quizGone: "その問題はもうありません。",
  quizEditWhileOpening: "この問題は出題を始めているところです。少し待ってからやり直してください。",
  quizListLoadFailed: "保存したクイズの一覧を読めませんでした。",
  quizListDamaged: "保存したクイズの一覧が壊れています。ファイルを直すか消してから進めてください。",
  quizInput: quizInputMessages.ja,
  quizImport: quizImportMessages.ja,
};

export const mainDictionaries: Readonly<Record<Locale, MainTexts>> = { en, ja };

/** 端末の言語の並びから、使う辞書を選ぶ。 */
export const mainTextsFor = (languages: readonly string[]): MainTexts =>
  mainDictionaries[pickLocale(languages)];
