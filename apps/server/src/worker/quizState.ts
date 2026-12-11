/** 開いている出題を置く Durable Object の KV のキー。 */
export const QUIZ_KEY = "quiz";

/**
 * 開いている出題。ストレージには出題の開始と締め切りの時刻と ID だけを置く。
 * 問題文・選択肢・正解はホストアプリの外へ出ないのでここには無い。誰が答えたかも置かない (接続の attachment とメモリで持つ)。
 */
export type OpenQuiz = Readonly<{ id: string; openedAt: number; closesAt: number }>;

/** 締め切りまでの残り (ミリ秒)。参加者へはこの値を渡す (端末の時計とのずれを避けるため、絶対時刻ではなく残りにする)。 */
export const remainingMs = (quiz: OpenQuiz, now: number): number =>
  Math.max(1, quiz.closesAt - now);
