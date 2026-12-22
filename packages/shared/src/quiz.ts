import * as v from "valibot";

/** 選択肢の文字 (最大 4 つ)。表示もこの文字で、サーバーと参加者に渡るのもこの文字だけ。出題は、この先頭から選択肢の数だけを使う。 */
export const QUIZ_CHOICES = ["A", "B", "C", "D"] as const;
export type QuizChoice = (typeof QUIZ_CHOICES)[number];
export const QUIZ_MIN_CHOICES = 2;
export const QUIZ_MAX_CHOICES = QUIZ_CHOICES.length;

/** 選択肢が `count` 個の出題で使う文字 (A から順に)。 */
export const quizChoicesFor = (count: number): readonly QuizChoice[] =>
  QUIZ_CHOICES.slice(0, count);

/** サーバーが open で受け付ける制限時間の範囲。ホストアプリが問題ごとに決める秒数 (5〜60 秒) を決める所ではなく、極端な値 (0 や数日) を弾くためだけにある。 */
export const MIN_QUIZ_DURATION_MS = 1_000;
export const MAX_QUIZ_DURATION_MS = 60_000;
/**
 * サーバーが、前に受け付けた open から次の open を受け付けるまでの最小の間隔 (ミリ秒)。これより早い open は黙って無視する。
 * アプリ自身は、1 秒以内に 2 つの出題を開かない (出題中は次を始められず、制限時間は最短でも 5 秒ある)。
 * 上限が止めるのは、ホストの鍵を持つスクリプトが open を連打して、1 回ごとの書き込み (1 日 10 万行の無料枠) と
 * 全参加者への配信を使い切ること。接続を閉じないのは、閉じると配布済みのアプリが再接続を繰り返すため。
 */
export const QUIZ_OPEN_MIN_INTERVAL_MS = 1_000;
/**
 * 締め切りのとき、ホストが結果を渡せる正解者の最大数。1 件は 100 バイトほどなので、WebSocket のメッセージの上限 (1 MiB) に
 * 十分収まる。会場の人数 (参加は IP ごとに 1 分 300 回まで) より多く、超えた分 (遅い順) は結果を受け取らず、正解の文字だけを見る。
 */
export const MAX_QUIZ_RESULTS = 1000;
/**
 * 1 人が 1 つの出題で送れる答えの数 (最初の答えと選び直しの合計)。超えた分は捨てて、連投と同じに数える。
 * 選び直しは 1 回ごとにホストへ流れるので、スクリプトが A と B を交互に送り続けて、ホストの画面と回線を埋めるのを止める。
 * 制限時間の中で人が選び直せる回数よりずっと大きく、正しいページは困らない。
 */
export const QUIZ_MAX_ANSWERS_PER_QUIZ = 30;
/** 出題の問題文と選択肢の最大文字数 (コードポイント単位)。投影して読める長さに収めるための上限。 */
export const QUIZ_QUESTION_MAX_CHARS = 100;
export const QUIZ_CHOICE_MAX_CHARS = 40;

export const quizChoiceSchema = v.picklist(QUIZ_CHOICES, "Pick a valid choice.");

/** ホストアプリが出題ごとに作る ID。サーバーは形だけ確かめる。 */
export const quizIdSchema = v.pipe(
  v.string(),
  v.regex(/^[A-Za-z0-9_-]{8,64}$/, "Invalid quiz ID."),
);

export const quizChoiceCountSchema = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(QUIZ_MIN_CHOICES),
  v.maxValue(QUIZ_MAX_CHOICES),
);

const rankSchema = v.pipe(v.number(), v.integer(), v.minValue(1));

/** 締め切りでホストが渡す、1 人ぶんの結果。正解者だけを載せる (間違えた人・答えなかった人は載せず、参加者には `you: null` が届く)。 */
export const quizResultEntrySchema = v.object({
  userId: v.pipe(v.string(), v.minLength(1)),
  rank: rankSchema,
  // 連続で正解した数 (今回を含む)。
  streak: v.pipe(v.number(), v.integer(), v.minValue(1)),
});

export const quizOpenHostMessageSchema = v.object({
  type: v.literal("quiz-open"),
  quizId: quizIdSchema,
  durationMs: v.pipe(
    v.number(),
    v.integer(),
    v.minValue(MIN_QUIZ_DURATION_MS),
    v.maxValue(MAX_QUIZ_DURATION_MS),
  ),
  // v0.0.5 までのアプリは送らない。無ければ 4 択として扱う。
  choiceCount: v.optional(quizChoiceCountSchema),
});

export const quizCloseHostMessageSchema = v.object({
  type: v.literal("quiz-close"),
  quizId: quizIdSchema,
  correct: quizChoiceSchema,
  results: v.pipe(v.array(quizResultEntrySchema), v.maxLength(MAX_QUIZ_RESULTS)),
});

/**
 * 参加者が答える。締め切りまで何度でも送り直せて、サーバーは最後の答えを持つ (順位も最後に選んだ時刻で決まる)。
 * 選び直すたびにホストへ中継するのは、オーバーレイが人数をその場で見せるため。締め切りにまとめて送る案は、それができないので採らなかった。
 */
export const quizAnswerParticipantMessageSchema = v.object({
  type: v.literal("quiz-answer"),
  quizId: quizIdSchema,
  choice: quizChoiceSchema,
});

/**
 * サーバーから参加者へ届くイベント。参加者の WebSocket は、これだけを受け取る。
 * 他の参加者の名前・答え・結果は載せない。問題文と選択肢の文面も載せない (ホストアプリの外へ出ない)。
 */
export const participantEventSchema = v.variant("type", [
  v.object({
    type: v.literal("quiz-open"),
    quizId: quizIdSchema,
    // 締め切りまでの残り。サーバーの時計で測った値で、受け取った端末の時計に足して使う (端末の時計のずれの影響を受けない)。
    remainingMs: v.pipe(v.number(), v.integer(), v.minValue(1)),
    // 出題の制限時間の全体。途中から入った人の残り時間の帯が、満タンの長さを知るための値。
    durationMs: v.pipe(v.number(), v.integer(), v.minValue(1)),
    // 選択肢の数。この数だけボタンを出す。count を知らない古いサーバーのイベントは 4 択として読む。
    choiceCount: v.optional(quizChoiceCountSchema, QUIZ_MAX_CHOICES),
    // 途中から (再読み込みや再接続で) 入った人が、すでに答えていれば、その選択肢。
    answered: v.nullable(quizChoiceSchema),
  }),
  v.object({
    type: v.literal("quiz-result"),
    quizId: quizIdSchema,
    correct: quizChoiceSchema,
    // この人が正解したときだけ入る。間違い・無回答は null。
    you: v.nullable(
      v.object({ rank: rankSchema, streak: v.pipe(v.number(), v.integer(), v.minValue(1)) }),
    ),
  }),
]);
