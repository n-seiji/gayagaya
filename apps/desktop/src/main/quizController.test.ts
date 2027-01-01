import {
  QUIZ_OPEN_MIN_INTERVAL_MS,
  type Comment,
  type HostMessage,
  type QuizChoice,
} from "@gayagaya/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ControlEvent, OverlayEvent, QuizStartInput, QuizView } from "../shared/types";
import {
  QUIZ_CLOSE_GRACE_MS,
  QUIZ_FINAL_RESULTS_MS,
  QUIZ_REVEAL_MS,
  QuizController,
} from "./quizController";
import { mainDictionaries } from "./texts";

const START: QuizStartInput = {
  question: "What is 1+1?",
  choices: ["1", "2", "3", "4"],
  correct: "B",
  seconds: 30,
};
const QUIZ_DURATION_MS = 30_000;
const QUIZ_ID = "quiz-id-0001";

let sent: HostMessage[];
let control: ControlEvent[];
let overlay: OverlayEvent[];
let connected: boolean;
let sendOk: boolean;
let ids: number;
let quiz: QuizController;
/** 単調時計。既定では端末の時計と同じだけ進み、時計だけが戻るテストでは別に動かす。 */
let monotonicSkew: number;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  sent = [];
  control = [];
  overlay = [];
  connected = true;
  sendOk = true;
  ids = 0;
  monotonicSkew = 0;
  quiz = new QuizController({
    texts: mainDictionaries.en,
    isConnected: () => connected,
    send: (message) => {
      if (sendOk) sent.push(message);
      return sendOk;
    },
    emitControl: (event) => control.push(event),
    emitOverlay: (event) => overlay.push(event),
    now: () => Date.now(),
    monotonicNow: () => Date.now() + monotonicSkew,
    newId: () => `quiz-id-${String((ids += 1)).padStart(4, "0")}`,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

const answer = (
  userId: string,
  choice: QuizChoice,
  elapsedMs = 1000,
  quizId = QUIZ_ID,
): Parameters<QuizController["handleAnswer"]>[0] => ({
  type: "quiz-answer",
  quizId,
  choice,
  user: { id: userId, name: `name-${userId}` },
  elapsedMs,
});

const lastView = (): QuizView | null => {
  const events = overlay.filter((event) => event.type === "quiz");
  const last = events.at(-1);
  if (!last || last.type !== "quiz") throw new Error("オーバーレイにクイズのイベントが無い");
  return last.view;
};
const lastState = () => {
  const last = control.filter((event) => event.type === "quiz").at(-1);
  if (!last || last.type !== "quiz") throw new Error("操作窓にクイズのイベントが無い");
  return last.state;
};
const closeMessage = () => sent.find((message) => message.type === "quiz-close");

/** 出題して、答えを渡し、締め切りまで時間を進める。 */
const playRound = (start: QuizStartInput, answers: readonly ReturnType<typeof answer>[]) => {
  quiz.start(start);
  for (const a of answers) quiz.handleAnswer(a);
};

describe("問題ごとの制限時間", () => {
  const SHORT = { ...START, seconds: 15 };

  it("その問題の秒数を、サーバーへの制限時間と、画面の締め切りと、操作窓の状態に使う", () => {
    quiz.start(SHORT);
    expect(sent).toEqual([
      { type: "quiz-open", quizId: QUIZ_ID, durationMs: 15_000, choiceCount: 4 },
    ]);
    expect(lastView()).toMatchObject({ closesAt: 1_000_000 + 15_000 });
    expect(lastState()).toMatchObject({ durationMs: 15_000, closesAt: 1_000_000 + 15_000 });
  });

  it("締め切りの猶予のあとに、その秒数で閉じる", () => {
    quiz.start(SHORT);
    vi.advanceTimersByTime(15_000 + QUIZ_CLOSE_GRACE_MS - 1);
    expect(closeMessage()).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(closeMessage()).toBeDefined();
  });

  it("採点は、その秒数を過ぎた答えを数えない", () => {
    quiz.start(SHORT);
    quiz.handleAnswer(answer("late", "B", 16_000));
    quiz.handleAnswer(answer("ok", "B", 14_000));
    quiz.closeNow();
    expect(closeMessage()).toMatchObject({
      results: [expect.objectContaining({ userId: "ok", rank: 1 })],
    });
  });
});

describe("出題を始める", () => {
  it("サーバーへ ID と制限時間と選択肢の数だけを送り、オーバーレイには問題文と選択肢と締め切りを出す。正解はどこにも出ない", () => {
    expect(quiz.start(START)).toEqual({ ok: true });

    expect(sent).toEqual([
      { type: "quiz-open", quizId: QUIZ_ID, durationMs: QUIZ_DURATION_MS, choiceCount: 4 },
    ]);
    expect(lastView()).toEqual({
      phase: "open",
      question: "What is 1+1?",
      choices: ["1", "2", "3", "4"],
      closesAt: 1_000_000 + QUIZ_DURATION_MS,
      crowd: [],
      notAnswered: 0,
    });
    expect(lastState()).toEqual({
      kind: "open",
      closesAt: 1_000_000 + QUIZ_DURATION_MS,
      durationMs: QUIZ_DURATION_MS,
      answerCount: 0,
    });
    const everything = JSON.stringify([sent, control, overlay]);
    expect(everything).not.toContain("correct");
    expect(everything).not.toContain('"B"');
  });

  it.each([
    ["入力が不正", () => quiz.start({ ...START, choices: ["1"] }), "2 to 4 choices"],
    [
      "つながっていない",
      () => {
        connected = false;
        return quiz.start(START);
      },
      "Connect",
    ],
    [
      "サーバーへ送れない",
      () => {
        sendOk = false;
        return quiz.start(START);
      },
      "server",
    ],
  ])("%s ときは始めず、理由を返す", (_label, run, message) => {
    const result = run();
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toContain(message);
    expect(lastStateOrIdle()).toEqual({ kind: "idle" });
    expect(sent).toEqual([]);
  });

  it("2 択は、選択肢の数 2 を送り、オーバーレイにも 2 つだけ渡す", () => {
    quiz.start({ question: "q", choices: ["はい", "いいえ"], correct: "B" });
    expect(sent).toEqual([
      { type: "quiz-open", quizId: QUIZ_ID, durationMs: QUIZ_DURATION_MS, choiceCount: 2 },
    ]);
    expect(lastView()).toMatchObject({ phase: "open", choices: ["はい", "いいえ"] });
  });

  it("出題中は、もう 1 つ始められない", () => {
    quiz.start(START);
    const second = quiz.start(START);
    expect(second.ok).toBe(false);
    expect(sent).toHaveLength(1);
  });
});

const lastStateOrIdle = () => {
  const last = control.filter((event) => event.type === "quiz").at(-1);
  return last && last.type === "quiz" ? last.state : { kind: "idle" };
};

describe("答えの受け取り", () => {
  it("同じ人の選び直しは人数を増やさない。別の出題の答えと出題前の答えは数えない", () => {
    quiz.handleAnswer(answer("early", "A"));
    quiz.start(START);
    quiz.handleAnswer(answer("a", "A"));
    quiz.handleAnswer(answer("a", "B", 2000));
    quiz.handleAnswer(answer("b", "A", 1000, "other-quiz-id"));
    quiz.handleAnswer(answer("c", "C"));
    expect(lastState()).toMatchObject({ kind: "open", answerCount: 2 });
  });

  it("答えが届くたびに、オーバーレイへ観客 (人ごとの番号と今の選択肢) を出し直す。名前も ID も載せない", () => {
    quiz.start(START);
    quiz.handleAnswer(answer("alice", "A"));
    quiz.handleAnswer(answer("bob", "B"));
    expect(lastView()).toMatchObject({
      phase: "open",
      crowd: [
        { key: 0, choice: "A" },
        { key: 1, choice: "B" },
      ],
    });

    quiz.handleAnswer(answer("alice", "C", 3000));
    expect(lastView()).toMatchObject({
      crowd: [
        { key: 0, choice: "C" },
        { key: 1, choice: "B" },
      ],
    });
    const everything = JSON.stringify(overlay);
    expect(everything).not.toContain("alice");
    expect(everything).not.toContain("name-");
  });

  it("オーバーレイが読み込み直したとき、観客も含めた今の画面を出し直せる", () => {
    quiz.start(START);
    quiz.handleAnswer(answer("alice", "A"));
    expect(quiz.overlayEvent()).toMatchObject({
      type: "quiz",
      view: { phase: "open", crowd: [{ key: 0, choice: "A" }] },
    });
  });

  it("選び直しは、締め切りの採点で最後の答えと最後の時間になる", () => {
    quiz.start(START);
    quiz.handleAnswer(answer("changer", "A", 500));
    quiz.handleAnswer(answer("early", "B", 3000));
    quiz.handleAnswer(answer("changer", "B", 8000));
    quiz.closeNow();
    expect(closeMessage()).toMatchObject({
      results: [
        { userId: "early", rank: 1 },
        { userId: "changer", rank: 2 },
      ],
    });
  });
});

describe("まだ答えていない人", () => {
  it("つながっている人数から答えた人数を引いた数を、出題の画面に出す。名前も ID も載せない", () => {
    quiz.setParticipants(5);
    quiz.start(START);
    expect(lastView()).toMatchObject({ phase: "open", notAnswered: 5 });

    quiz.handleAnswer(answer("alice", "A"));
    quiz.handleAnswer(answer("bob", "B"));
    expect(lastView()).toMatchObject({ notAnswered: 3 });
    // 選び直しでは、答えていない人は増えも減りもしない。
    quiz.handleAnswer(answer("alice", "C", 3000));
    expect(lastView()).toMatchObject({ notAnswered: 3 });
  });

  it("出題中に人数が変わったら、答えは変わらないまま画面だけを出し直す。変わらなければ出し直さない", () => {
    quiz.start(START);
    quiz.handleAnswer(answer("alice", "A"));
    const before = overlay.length;
    quiz.setParticipants(4);
    expect(overlay).toHaveLength(before + 1);
    expect(lastView()).toMatchObject({ crowd: [{ key: 0, choice: "A" }], notAnswered: 3 });
    expect(control.filter((e) => e.type === "quiz").at(-1)).toMatchObject({
      state: { kind: "open", answerCount: 1 },
    });
    quiz.setParticipants(4);
    expect(overlay).toHaveLength(before + 1);
  });

  it("答えた人がつながりを切って人数を上回っても、負にはしない", () => {
    quiz.start(START);
    quiz.handleAnswer(answer("alice", "A"));
    quiz.handleAnswer(answer("bob", "A"));
    quiz.setParticipants(1);
    expect(lastView()).toMatchObject({ notAnswered: 0 });
  });

  it("発表の画面にも、締め切りの時点の数を載せる。発表のあとに人数が変わっても動かさない", () => {
    quiz.setParticipants(4);
    playRound(START, [answer("a", "B")]);
    quiz.closeNow();
    expect(lastView()).toMatchObject({ phase: "revealed", notAnswered: 3 });
    const before = overlay.length;
    quiz.setParticipants(9);
    expect(overlay).toHaveLength(before);
  });

  it("オーバーレイが読み込み直したときの画面にも載る。ルームを離れたら人数を忘れる", () => {
    quiz.setParticipants(3);
    quiz.start(START);
    expect(quiz.overlayEvent()).toMatchObject({ view: { notAnswered: 3 } });
    quiz.closeNow();
    quiz.reset();
    quiz.start(START);
    expect(lastView()).toMatchObject({ notAnswered: 0 });
  });
});

describe("選択肢の数の外の答え", () => {
  it("2 択で C が届いても (選択肢の数を知らない古いサーバー経由など) 数えない", () => {
    quiz.start({ question: "q", choices: ["はい", "いいえ"], correct: "B" });
    quiz.handleAnswer(answer("a", "C"));
    quiz.handleAnswer(answer("b", "A"));
    expect(lastState()).toMatchObject({ kind: "open", answerCount: 1 });
  });
});

describe("締め切りと発表", () => {
  it("締め切り + 猶予で自動的に閉じ、正解と正解者の順位をサーバーへ送り、オーバーレイに正解と人数と正解者を出す", () => {
    playRound(START, [
      answer("slow", "B", 9000),
      answer("fast", "B", 2000),
      answer("wrong", "A", 100),
    ]);

    vi.advanceTimersByTime(QUIZ_DURATION_MS + QUIZ_CLOSE_GRACE_MS - 1);
    expect(closeMessage()).toBeUndefined();
    vi.advanceTimersByTime(1);

    expect(closeMessage()).toEqual({
      type: "quiz-close",
      quizId: QUIZ_ID,
      correct: "B",
      results: [
        { userId: "fast", rank: 1, streak: 1 },
        { userId: "slow", rank: 2, streak: 1 },
      ],
    });
    expect(lastView()).toEqual({
      phase: "revealed",
      question: "What is 1+1?",
      choices: ["1", "2", "3", "4"],
      correct: "B",
      crowd: [
        { key: 0, choice: "B" },
        { key: 1, choice: "B" },
        { key: 2, choice: "A" },
      ],
      notAnswered: 0,
      winners: ["name-fast", "name-slow"],
      moreWinners: 0,
    });
    expect(lastState()).toEqual({ kind: "revealed" });
  });

  it("締め切りから発表まで 2 秒待つ (回線の遅い人の最後の選び直しを採点に入れるため)", () => {
    playRound(START, [answer("a", "B")]);
    vi.advanceTimersByTime(QUIZ_DURATION_MS + 1_999);
    expect(closeMessage()).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(closeMessage()).toBeDefined();
  });

  it("「今すぐ閉じる」は猶予を待たずに閉じ、あとで締め切りが来ても二重に閉じない", () => {
    playRound(START, [answer("a", "B")]);
    quiz.closeNow();
    expect(sent.filter((m) => m.type === "quiz-close")).toHaveLength(1);
    vi.advanceTimersByTime(QUIZ_DURATION_MS + QUIZ_CLOSE_GRACE_MS);
    expect(sent.filter((m) => m.type === "quiz-close")).toHaveLength(1);
  });

  it("締め切り後に届いた答えは数えない", () => {
    playRound(START, [answer("a", "B")]);
    quiz.closeNow();
    quiz.handleAnswer(answer("late", "B"));
    expect(lastView()).toMatchObject({
      phase: "revealed",
      crowd: [{ key: 0, choice: "B" }],
    });
  });

  it("正解者の名前は 10 人まで出し、残りは人数で示す", () => {
    playRound(
      START,
      Array.from({ length: 13 }, (_, i) => answer(`u${i}`, "B", 100 + i)),
    );
    quiz.closeNow();
    const view = lastView();
    expect(view).toMatchObject({ phase: "revealed", moreWinners: 3 });
    expect(view?.phase === "revealed" && view.winners).toHaveLength(10);
    expect(view?.phase === "revealed" && view.winners[0]).toBe("name-u0");
  });

  it("発表が終わったら、上位の順位を挟まずに表示を消す", () => {
    const answers = Array.from({ length: 7 }, (_, i) => answer(`u${i}`, "B", 100 * (i + 1)));
    playRound(START, answers);
    quiz.closeNow();

    vi.advanceTimersByTime(QUIZ_REVEAL_MS);
    expect(lastState()).toEqual({ kind: "idle" });
    expect(lastView()).toBeNull();
  });

  it("誰も正解しなかったら、順位は出さずに発表のあとで表示を消す", () => {
    playRound(START, [answer("a", "A")]);
    quiz.closeNow();
    vi.advanceTimersByTime(QUIZ_REVEAL_MS);
    expect(lastState()).toEqual({ kind: "idle" });
    expect(lastView()).toBeNull();
  });

  it("サーバーへ送れなくても、画面の発表は進める", () => {
    playRound(START, [answer("a", "B")]);
    sendOk = false;
    quiz.closeNow();
    expect(lastState()).toEqual({ kind: "revealed" });
  });

  it("成績は出題をまたいで積み上がり、連続正解も数える", () => {
    playRound(START, [answer("a", "B", 1000), answer("b", "B", 2000)]);
    quiz.closeNow();
    vi.advanceTimersByTime(QUIZ_OPEN_MIN_INTERVAL_MS * 2);
    playRound({ ...START, correct: "A" }, [
      answer("a", "A", 500, "quiz-id-0002"),
      answer("b", "C", 500, "quiz-id-0002"),
    ]);
    quiz.closeNow();

    const closes = sent.filter((m) => m.type === "quiz-close");
    expect(closes[1]).toMatchObject({ results: [{ userId: "a", rank: 1, streak: 2 }] });
  });
});

describe("最終結果と表示を消す操作", () => {
  const finishOne = () => {
    playRound(
      START,
      Array.from({ length: 12 }, (_, i) => answer(`u${i}`, "B", 100 * (i + 1))),
    );
    quiz.closeNow();
  };

  it("出題中でなければ、上位 10 人の最終結果を出し、決めた時間で消える", () => {
    finishOne();
    quiz.showFinalResults();
    const view = lastView();
    expect(view?.phase === "ranking" && view.scope).toBe("final");
    expect(view?.phase === "ranking" && view.entries[0]).toEqual({
      rank: 1,
      name: "name-u0",
      score: 1,
    });
    expect(view?.phase === "ranking" && view.entries).toHaveLength(10);
    vi.advanceTimersByTime(QUIZ_FINAL_RESULTS_MS);
    expect(lastView()).toBeNull();
  });

  it("出題中は最終結果を出さない", () => {
    quiz.start(START);
    quiz.showFinalResults();
    expect(lastState()).toMatchObject({ kind: "open" });
    expect(lastView()?.phase).toBe("open");
  });

  it("「表示を消す」で、発表中でもすぐ消え、あとのタイマーは何もしない", () => {
    finishOne();
    quiz.hide();
    expect(lastState()).toEqual({ kind: "idle" });
    expect(lastView()).toBeNull();
    const eventsBefore = overlay.length;
    vi.advanceTimersByTime(QUIZ_REVEAL_MS);
    expect(overlay).toHaveLength(eventsBefore);
  });

  it("発表や順位の表示中でも、次の出題を始められる", () => {
    finishOne();
    vi.advanceTimersByTime(QUIZ_OPEN_MIN_INTERVAL_MS * 2);
    expect(quiz.start(START).ok).toBe(true);
    expect(lastState()).toMatchObject({ kind: "open" });
    vi.advanceTimersByTime(QUIZ_REVEAL_MS);
    expect(lastState()).toMatchObject({ kind: "open" });
  });

  it("ルームを離れたら成績も出題も消える", () => {
    finishOne();
    quiz.start(START);
    quiz.reset();
    expect(lastState()).toEqual({ kind: "idle" });
    expect(lastView()).toBeNull();
    vi.advanceTimersByTime(QUIZ_DURATION_MS + QUIZ_CLOSE_GRACE_MS);
    expect(sent.filter((m) => m.type === "quiz-close")).toHaveLength(1);

    quiz.showFinalResults();
    const view = lastView();
    expect(view?.phase === "ranking" && view.entries).toEqual([]);
  });
});

describe("金額ランキング", () => {
  const tip = (seq: number, id: string, amount: Comment["superchatAmount"]): Comment => ({
    id: `c-${seq}`,
    body: "x",
    direction: "rtl",
    superchatAmount: amount,
    flowSpeed: "normal",
    textSize: "medium",
    seq,
    createdAt: seq,
    user: { id, name: `name-${id}` },
  });

  it("合計金額の多い上位 5 人を、同額は同順位で出し、決めた時間で消える", () => {
    quiz.showSuperchatRanking([
      tip(1, "a", 1000),
      tip(2, "b", 1000),
      tip(3, "c", 500),
      tip(4, "d", 500),
      tip(5, "e", 100),
      tip(6, "f", 100),
    ]);
    expect(lastState()).toEqual({ kind: "ranking" });
    const view = lastView();
    expect(view?.phase === "ranking" && view.scope).toBe("superchat");
    expect(view?.phase === "ranking" && view.entries).toEqual([
      { rank: 1, name: "name-a", score: 1000 },
      { rank: 1, name: "name-b", score: 1000 },
      { rank: 3, name: "name-c", score: 500 },
      { rank: 3, name: "name-d", score: 500 },
      { rank: 5, name: "name-e", score: 100 },
    ]);
    vi.advanceTimersByTime(QUIZ_FINAL_RESULTS_MS);
    expect(lastView()).toBeNull();
    expect(lastState()).toEqual({ kind: "idle" });
  });

  it("スパチャした人が誰もいなければ、何も出さない", () => {
    quiz.showSuperchatRanking([tip(1, "a", null)]);
    expect(overlay).toEqual([]);
    expect(control).toEqual([]);
  });

  it("出題中は出さない", () => {
    quiz.start(START);
    quiz.showSuperchatRanking([tip(1, "a", 500)]);
    expect(lastView()?.phase).toBe("open");
  });

  it("「表示を消す」で消せる", () => {
    quiz.showSuperchatRanking([tip(1, "a", 500)]);
    quiz.hide();
    expect(lastView()).toBeNull();
  });
});

const lastNotice = () => {
  const last = control.filter((event) => event.type === "quiz-notice").at(-1);
  if (!last || last.type !== "quiz-notice") throw new Error("操作窓にお知らせのイベントが無い");
  return last.message;
};

describe("結果を参加者へ送れなかったとき", () => {
  it("締め切りのときにサーバーへ送れなければ、操作窓にお知らせを出しつつ、画面の発表は進める", () => {
    playRound(START, [answer("a", "B")]);
    sendOk = false;
    quiz.closeNow();
    expect(lastNotice()).toBe("Couldn't send the results to phones. The connection was down.");
    expect(lastState()).toEqual({ kind: "revealed" });
  });

  it("送れたときは、お知らせを出さない", () => {
    playRound(START, [answer("a", "B")]);
    quiz.closeNow();
    expect(lastNotice()).toBeNull();
  });

  it("お知らせは発表や順位が消えても残り、次の出題を始めると消える", () => {
    quiz.start(START);
    sendOk = false;
    quiz.closeNow();
    vi.advanceTimersByTime(QUIZ_REVEAL_MS);
    expect(lastNotice()).not.toBeNull();

    sendOk = true;
    quiz.start(START);
    expect(lastNotice()).toBeNull();
  });

  it("ルームを離れたら、お知らせも消える", () => {
    quiz.start(START);
    sendOk = false;
    quiz.closeNow();
    quiz.reset();
    expect(lastNotice()).toBeNull();
  });

  it("お知らせは、操作窓が読み込み直したときの初期イベントにも含まれる", () => {
    quiz.start(START);
    sendOk = false;
    quiz.closeNow();
    expect(quiz.controlEvents()).toContainEqual({
      type: "quiz-notice",
      message: "Couldn't send the results to phones. The connection was down.",
    });
  });
});

describe("サーバーがクイズに対応していないとき", () => {
  it("出題中なら、出題を取り消して画面から消し、成績も結果の送信も残さず、操作窓にお知らせを出す", () => {
    quiz.start(START);
    quiz.handleAnswer(answer("a", "B"));
    quiz.serverRejectedQuiz();

    expect(lastView()).toBeNull();
    expect(lastState()).toEqual({ kind: "idle" });
    expect(lastNotice()).toBe("This server doesn't support quizzes yet. Update the server.");
    vi.advanceTimersByTime(QUIZ_DURATION_MS + QUIZ_CLOSE_GRACE_MS + QUIZ_REVEAL_MS);
    expect(closeMessage()).toBeUndefined();

    quiz.showFinalResults();
    const view = lastView();
    expect(view?.phase === "ranking" && view.entries).toEqual([]);
  });

  it("出題中でなければ、何も変えない", () => {
    quiz.start(START);
    quiz.closeNow();
    const before = [control.length, overlay.length];
    quiz.serverRejectedQuiz();
    expect([control.length, overlay.length]).toEqual(before);
  });
});

describe("出題の間隔", () => {
  /** サーバーが黙って捨てる 1 秒に、回線の揺れの余裕 0.5 秒を足した間隔。 */
  const GAP_MS = QUIZ_OPEN_MIN_INTERVAL_MS + 500;

  it("前の出題から間隔が空いていなければ、サーバーへ送らず断り、「出した」扱いの元になる成功も返さない", () => {
    quiz.start(START);
    quiz.closeNow();
    vi.advanceTimersByTime(GAP_MS - 1);
    expect(quiz.start(START)).toEqual({ ok: false, message: mainDictionaries.en.quizOpenTooSoon });
    expect(sent.filter((m) => m.type === "quiz-open")).toHaveLength(1);
    expect(lastState()).toEqual({ kind: "revealed" });
  });

  it("間隔が空いたら出せる", () => {
    quiz.start(START);
    quiz.closeNow();
    vi.advanceTimersByTime(GAP_MS);
    expect(quiz.start(START)).toEqual({ ok: true });
  });

  it("端末の時計が戻っても、実際に間隔が空いていれば出せる", () => {
    quiz.start(START);
    quiz.closeNow();
    vi.advanceTimersByTime(GAP_MS);
    // 端末の時計だけが 2 分戻る。単調時計は戻らない。
    vi.setSystemTime(Date.now() - 120_000);
    monotonicSkew = 120_000;
    expect(quiz.start(START)).toEqual({ ok: true });
  });

  it("出題できたら、ショートカットで断られたときの知らせも消す", () => {
    quiz.start(START);
    // 断った理由は、呼んだ側 (main.ts) が直接操作窓へ出すので、ここには残っていない。
    expect(control).toContainEqual({ type: "quiz-notice", message: null });
  });

  it("サーバーへ送れなかった出題は、間隔の起点にしない", () => {
    sendOk = false;
    expect(quiz.start(START).ok).toBe(false);
    sendOk = true;
    expect(quiz.start(START)).toEqual({ ok: true });
  });

  it("ルームを離れたら起点を忘れ、新しいルームですぐ出せる", () => {
    quiz.start(START);
    quiz.reset();
    expect(quiz.start(START)).toEqual({ ok: true });
  });
});
