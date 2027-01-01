import { pickLocale, type Locale } from "@gayagaya/shared";
import { quizInputMessages } from "../shared/quizInputTexts";

// 操作窓の文言。日本語は英語と同じキーを全部持つ (足りないと tsc が落ちる)。
// 訳さないもの: ブランド名と一言 (TAGLINE)、参加者が書いた文字。
const en = {
  /** 失敗の文の前に付く見出し (後ろに ": 理由" が続く)。 */
  createFailed: "Couldn't create the room",
  endFailed: "Couldn't end the room",
  copyFailed: "Couldn't copy the link",
  exportFailed: "Couldn't export",
  overlaySwitchFailed: "Couldn't switch the overlay",
  soundSwitchFailed: "Couldn't switch the sound",
  quizUpdateFailed: "Couldn't update the quiz",
  commentDeleteFailed: "Couldn't delete the comment",
  serverSettingsFailed: "Couldn't read the server settings",
  stateLoadFailed: "Couldn't load the state",
  exportedTo: (path: string): string => `Exported to ${path}`,
  confirmEndRoom:
    "End this room?\nThe copy on the server disappears when the room expires. Comments saved on this Mac stay.",
  showOverlay: "Show overlay",
  sound: "Sound",
  overlayDisplay: "Overlay display",
  displaySwitchFailed: "Couldn't switch the display",
  displayNumber: (number: number): string => `Display ${number}`,
  primaryDisplayMark: "(primary)",

  qrLabel: "QR code for the join link",
  deleteComment: "Delete",
  commentsTitle: "Comments",
  peopleTitle: "People",

  status: {
    connecting: "Connecting…",
    connected: "Connected",
    disconnected: "Disconnected (reconnecting…)",
  },
  roomLifetimeNote: "Rooms last 24 hours. Comments are saved only on this Mac.",
  googleRequiredNote: "Google sign-in required",
  requireGoogle: "Require Google sign-in",
  allowedDomains: "Allowed email domains (comma separated, optional)",
  createRoom: "Create room",
  exportJson: "Export (JSON)",
  endRoom: "End room",
  copy: "Copy",
  until: (time: string): string => `Until ${time}`,
  creatingRoom: "Creating room…",
  endingRoom: "Ending room…",
  roomExpired: "This room has expired",

  quizTitle: "Quiz",
  questionField: "Question",
  choiceField: (letter: string): string => `Choice ${letter}`,
  choiceIsCorrect: (letter: string): string => `Choice ${letter} is correct`,
  addChoice: "Add choice",
  removeChoice: (letter: string): string => `Remove choice ${letter}`,
  save: "Save",
  secondsField: "Seconds to answer",
  secondsForAll: "Seconds for all questions",
  applySeconds: "Apply",
  remove: "Delete",
  cancel: "Cancel",
  editQuestion: "Edit question",
  closeNow: "Close now",
  reorderQuestion: (number: number): string =>
    `Reorder question ${number}. Alt plus arrow up or down moves it.`,
  gripTitle: "Drag, or press Alt+↑ / Alt+↓",
  questionNumber: (number: number): string => `Question ${number}`,
  questionAsked: (number: number): string => `Question ${number}, asked`,
  editQuestionNumber: (number: number): string => `Edit question ${number}`,
  showQuestionNumber: (number: number): string => `Show question ${number}`,
  startQuestionNumber: (number: number): string => `Start question ${number}`,
  addQuestion: "Add question",
  addInBulk: "Add in bulk",
  bulkEditor: "Add questions in bulk",
  copyPrompt: "Copy prompt for AI",
  promptCopied: "Copied",
  promptCopyFailed: "Couldn't copy the prompt",
  pasteQuizzes: "Paste the AI's output here",
  importQuizzes: "Import",
  reorderHint: "Drag a row by its handle, or press Alt+↑ / Alt+↓ on it, to reorder.",
  showFinal: "Show final results",
  showTippers: "Show top tippers",
  hide: "Hide",
  noQuestions: "No questions yet. Add the first one below.",
  allAsked: "All questions asked",
  endOfList: "End of the list. Tap a question to ask it again or skip back",
  timeLeft: (seconds: number): string => `${seconds}s left`,
  timeLeftLabel: "Time left",
  /** 回答数の前後に付ける語。数字だけ強調して表示するため、文を 2 つに割ってある。 */
  answeredAround: ["", " answered"] as readonly [string, string],
  asked: "asked",
  disconnectedHint: "Quizzes can start once the room is connected.",
  shortcutHint: (keys: string): string =>
    `${keys} advances the quiz (ask the next question, or show the answer) from any app.`,
  shortcutFailed: (keys: string): string =>
    `Couldn't register ${keys}: another app is using it. Use the menu bar icon instead.`,
  quizInput: quizInputMessages.en,
};

export type ControlTexts = typeof en;

const ja: ControlTexts = {
  createFailed: "ルームを作れませんでした",
  endFailed: "ルームを終えられませんでした",
  copyFailed: "リンクをコピーできませんでした",
  exportFailed: "書き出せませんでした",
  overlaySwitchFailed: "オーバーレイを切り替えられませんでした",
  soundSwitchFailed: "効果音を切り替えられませんでした",
  quizUpdateFailed: "クイズを更新できませんでした",
  commentDeleteFailed: "コメントを削除できませんでした",
  serverSettingsFailed: "サーバーの設定を読めませんでした",
  stateLoadFailed: "状態を読み込めませんでした",
  exportedTo: (path) => `${path} に書き出しました`,
  confirmEndRoom:
    "このルームを終えますか？\nサーバーにあるコピーは、ルームの期限で消えます。この Mac に保存したコメントは残ります。",
  showOverlay: "オーバーレイを表示",
  sound: "効果音",
  overlayDisplay: "オーバーレイを出すディスプレイ",
  displaySwitchFailed: "ディスプレイを切り替えられませんでした",
  displayNumber: (number: number): string => `ディスプレイ ${number}`,
  primaryDisplayMark: "(メイン)",

  qrLabel: "参加用リンクの QR コード",
  deleteComment: "削除",
  commentsTitle: "コメント",
  peopleTitle: "参加者",

  status: {
    connecting: "接続中…",
    connected: "接続済み",
    disconnected: "切断されました (再接続中…)",
  },
  roomLifetimeNote: "ルームは 24 時間で消えます。コメントはこの Mac にだけ保存されます。",
  googleRequiredNote: "Google ログインが必要",
  requireGoogle: "Google ログインを必須にする",
  allowedDomains: "許可するメールドメイン (カンマ区切り、省略可)",
  createRoom: "ルームを作る",
  exportJson: "書き出す (JSON)",
  endRoom: "ルームを終える",
  copy: "コピー",
  until: (time) => `${time} まで`,
  creatingRoom: "ルームを作っています…",
  endingRoom: "ルームを終えています…",
  roomExpired: "このルームは期限が切れました",

  quizTitle: "クイズ",
  questionField: "問題文",
  choiceField: (letter) => `選択肢 ${letter}`,
  choiceIsCorrect: (letter) => `選択肢 ${letter} が正解`,
  addChoice: "選択肢を追加",
  removeChoice: (letter) => `選択肢 ${letter} を削除`,
  save: "保存",
  secondsField: "回答の制限時間 (秒)",
  secondsForAll: "全問の制限時間 (秒)",
  applySeconds: "適用",
  remove: "削除",
  cancel: "キャンセル",
  editQuestion: "問題を編集",
  closeNow: "締め切る",
  reorderQuestion: (number) =>
    `問題 ${number} を並べ替え。Alt を押しながら上下の矢印で動かせます。`,
  gripTitle: "ドラッグ、または Alt+↑ / Alt+↓",
  questionNumber: (number) => `問題 ${number}`,
  questionAsked: (number) => `問題 ${number} (出題済み)`,
  editQuestionNumber: (number) => `問題 ${number} を編集`,
  showQuestionNumber: (number) => `問題 ${number} を表示`,
  startQuestionNumber: (number) => `問題 ${number} を出す`,
  addQuestion: "問題を追加",
  addInBulk: "まとめて追加",
  bulkEditor: "問題をまとめて追加",
  copyPrompt: "AI への指示をコピー",
  promptCopied: "コピーしました",
  promptCopyFailed: "指示をコピーできませんでした",
  pasteQuizzes: "ここに AI の出力を貼り付け",
  importQuizzes: "取り込む",
  reorderHint: "行の取っ手をドラッグするか、取っ手で Alt+↑ / Alt+↓ を押すと並べ替えられます。",
  showFinal: "最終結果を出す",
  showTippers: "金額ランキングを出す",
  hide: "隠す",
  noQuestions: "問題はまだありません。下から最初の 1 問を追加してください。",
  allAsked: "全問を出しました",
  endOfList: "リストの最後です。問題を選ぶと、もう一度出したり戻ったりできます。",
  timeLeft: (seconds) => `残り ${seconds} 秒`,
  timeLeftLabel: "残り時間",
  answeredAround: ["", " 人が回答"],
  asked: "出題済み",
  disconnectedHint: "ルームにつながると、クイズを始められます。",
  shortcutHint: (keys) =>
    `${keys} でクイズを進められます (次の問題を出す・正解を出す)。どのアプリの上でも使えます。`,
  shortcutFailed: (keys) =>
    `${keys} を登録できませんでした。ほかのアプリが使っています。メニューバーのアイコンから進められます。`,
  quizInput: quizInputMessages.ja,
};

export const controlDictionaries: Readonly<Record<Locale, ControlTexts>> = { en, ja };

/** 端末の言語の並びから、使う辞書を選ぶ。 */
export const controlTextsFor = (languages: readonly string[]): ControlTexts =>
  controlDictionaries[pickLocale(languages)];

export const locale: Locale = pickLocale(navigator.languages);
/** この窓で使う辞書。読み込み時に 1 度だけ決める。テストする関数は、これを読まずに文を引数で受ける。 */
export const t: ControlTexts = controlDictionaries[locale];
