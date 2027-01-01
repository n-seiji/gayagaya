import type { QuizState } from "./types";

/**
 * クイズを進める全体のショートカット。⌘⇧Q (ログアウト) や ⌃⌘Q (画面ロック) などの macOS のキーと、
 * Keynote・PowerPoint・Google スライドの発表中のキー (矢印・Space・Return・B・W・Esc) を避け、
 * 修飾キーを 2 つ重ねて、N (Next) にした。⌃⌥Space は入力ソースの切り替えと、⌃⌥矢印は Rectangle などと重なるので使わない。
 */
export const QUIZ_ADVANCE_ACCELERATOR = "Control+Alt+N";
/** 画面に出す書き方。 */
export const QUIZ_ADVANCE_KEYS = "⌃⌥N";

/** 全体のショートカットを受け付けない間隔 (ミリ秒)。押しっぱなしや連打で、発表を飛ばして次の問題へ進まないため。 */
export const SHORTCUT_COOLDOWN_MS = 800;

/** `lastAt` は、前に実際に進めた時刻 (まだ無ければ undefined)。時刻は端末の時計が合わせ直されても戻らない単調時計のもの。 */
export const shouldAcceptShortcut = (lastAt: number | undefined, now: number): boolean =>
  lastAt === undefined || now - lastAt >= SHORTCUT_COOLDOWN_MS;

/**
 * クイズの状態が変わったときの、ショートカットの起点。出題中以外から出題中になったとき (操作窓・メニューバー・ショートカットのどの入口でも)
 * その時刻にする。回答数の更新 (出題中どうし) では延ばさない。
 */
export const shortcutBaseAfterQuizChange = (
  lastAt: number | undefined,
  previous: QuizState,
  next: QuizState,
  now: number,
): number | undefined => (previous.kind !== "open" && next.kind === "open" ? now : lastAt);
