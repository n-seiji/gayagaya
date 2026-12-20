import { QUIZ_MAX_CHOICES } from "@gayagaya/shared";

/** 開いている出題を置く Durable Object の KV のキー。 */
export const QUIZ_KEY = "quiz";

/**
 * 開いている出題。ストレージには出題の開始と締め切りの時刻と ID と選択肢の数だけを置く。
 * 問題文・選択肢・正解はホストアプリの外へ出ないのでここには無い。誰が答えたかも置かない (接続の attachment とメモリで持つ)。
 */
export type OpenQuiz = Readonly<{
  id: string;
  openedAt: number;
  closesAt: number;
  /** 選択肢の数 (2〜4)。答えと正解は、この数の範囲の文字だけを受け付ける。 */
  choiceCount: number;
}>;

/** 締め切りまでの残り (ミリ秒)。参加者へはこの値を渡す (端末の時計とのずれを避けるため、絶対時刻ではなく残りにする)。 */
export const remainingMs = (quiz: OpenQuiz, now: number): number =>
  Math.max(1, quiz.closesAt - now);

/** ストレージに残っている出題。選択肢の数を持たなかった版 (v0.0.5 以前のアプリの出題) の記録は、`choiceCount` が無い。 */
export type StoredQuiz = Omit<OpenQuiz, "choiceCount"> & Partial<Pick<OpenQuiz, "choiceCount">>;

/** 保存してある記録を出題として読む。選択肢の数が無ければ 4 択。 */
export const storedQuiz = (stored: StoredQuiz | undefined): OpenQuiz | null =>
  stored ? { ...stored, choiceCount: stored.choiceCount ?? QUIZ_MAX_CHOICES } : null;
