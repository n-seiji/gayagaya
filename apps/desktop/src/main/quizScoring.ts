import { MAX_QUIZ_RESULTS, QUIZ_CHOICES, type QuizChoice } from "@gayagaya/shared";

/** 参加者の 1 回の答え。`elapsedMs` はサーバーの時計で測った、出題から受信までの時間。 */
export type QuizAnswer = Readonly<{
  userId: string;
  name: string;
  choice: QuizChoice;
  elapsedMs: number;
}>;

/** 1 人の通算の成績。正解したことのある人だけが載る (間違えただけの人は、順位に出ないので持たない)。 */
export type Standing = Readonly<{
  userId: string;
  name: string;
  correctCount: number;
  /** 正解した問題だけの、答えの時間の合計。間違えた問題の時間は入れない。 */
  totalMs: number;
  /** 直近から数えた連続正解数。間違い・無回答で 0 に戻る。 */
  streak: number;
}>;

export type Scoreboard = ReadonlyMap<string, Standing>;
export type RankedStanding = Standing & Readonly<{ rank: number }>;

export const emptyScoreboard: Scoreboard = new Map();

/**
 * 答えを集める。同じ人の 2 回目と、制限時間を過ぎた答えは無視する (サーバーも弾くが、ホストの採点でも守る:
 * 再読み込みと休止が重なると、サーバーは答え済みを忘れうる)。渡した集まりは書き換えず、新しいものを返す。
 */
export const recordAnswer = (
  answers: ReadonlyMap<string, QuizAnswer>,
  answer: QuizAnswer,
  durationMs: number,
): ReadonlyMap<string, QuizAnswer> =>
  answers.has(answer.userId) || answer.elapsedMs > durationMs
    ? answers
    : new Map([...answers, [answer.userId, answer]]);

const isBetter = (a: Standing, b: Standing): boolean =>
  a.correctCount > b.correctCount || (a.correctCount === b.correctCount && a.totalMs < b.totalMs);

/** 順位を付けて並べる。正解数が多い順、同じなら合計時間が短い順で、すべて同じ人は同じ順位 (次は人数ぶん飛ぶ)。 */
export const rankScoreboard = (board: Scoreboard): readonly RankedStanding[] => {
  const standings = [...board.values()];
  return standings
    .map((standing) => ({
      ...standing,
      rank: 1 + standings.filter((other) => isBetter(other, standing)).length,
    }))
    .sort((a, b) => a.rank - b.rank);
};

export type QuizOutcome = Readonly<{
  board: Scoreboard;
  /** 選択肢ごとに選んだ人数。 */
  counts: Readonly<Record<QuizChoice, number>>;
  /** 正解者。答えが速い順 (同じ時間なら届いた順)。 */
  correctAnswers: readonly QuizAnswer[];
  /** サーバーへ渡す結果。`correctAnswers` と同じ順で、順位はこの問題を終えた時点の通算の順位。上限を超えた遅い人は載せない。 */
  results: readonly Readonly<{ userId: string; rank: number; streak: number }>[];
}>;

/** 1 問を採点して、通算の成績を進める。渡した成績表は書き換えない。 */
export const scoreQuiz = (
  board: Scoreboard,
  answers: ReadonlyMap<string, QuizAnswer>,
  correct: QuizChoice,
): QuizOutcome => {
  const counts = Object.fromEntries(QUIZ_CHOICES.map((choice) => [choice, 0])) as Record<
    QuizChoice,
    number
  >;
  for (const { choice } of answers.values()) counts[choice] += 1;

  const correctAnswers = [...answers.values()]
    .filter((answer) => answer.choice === correct)
    .sort((a, b) => a.elapsedMs - b.elapsedMs);

  const next = new Map<string, Standing>(
    [...board].map(([userId, standing]) => [userId, { ...standing, streak: 0 }]),
  );
  for (const { userId, name, elapsedMs } of correctAnswers) {
    const previous = board.get(userId);
    next.set(userId, {
      userId,
      name,
      correctCount: (previous?.correctCount ?? 0) + 1,
      totalMs: (previous?.totalMs ?? 0) + elapsedMs,
      streak: (previous?.streak ?? 0) + 1,
    });
  }

  const ranks = new Map(rankScoreboard(next).map((standing) => [standing.userId, standing.rank]));
  const results = correctAnswers.slice(0, MAX_QUIZ_RESULTS).map(({ userId }) => ({
    userId,
    rank: ranks.get(userId) ?? 0,
    streak: next.get(userId)?.streak ?? 0,
  }));
  return { board: next, counts, correctAnswers, results };
};
