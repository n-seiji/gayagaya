import { type Comment, type HostMessage, type QuizChoice } from "@gayagaya/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ControlEvent,
  OverlayEvent,
  QuizStartInput,
  QuizOpenResult,
  QuizView,
} from "../shared/types";
import {
  QUIZ_CLOSE_GRACE_MS,
  QUIZ_OPEN_ACK_TIMEOUT_MS,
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

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  sent = [];
  control = [];
  overlay = [];
  connected = true;
  sendOk = true;
  ids = 0;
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
    newId: () => `quiz-id-${String((ids += 1)).padStart(4, "0")}`,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

/** 受理の返事。既定は、いちばん新しく送った出題への受理。 */
const reply = (accepted: boolean, quizId = lastOpenId()): void =>
  quiz.handleOpenResult({ type: "quiz-open-result", quizId, accepted });
const lastOpenId = (): string => {
  const open = sent.filter((m) => m.type === "quiz-open").at(-1);
  if (open?.type !== "quiz-open") throw new Error("quiz-open を送っていない");
  return open.quizId;
};
/** 出題を始め、サーバーが受理した返事をすぐ返す。開始の結果は、返事のあとに解決する。 */
const begin = (input: unknown): Promise<QuizOpenResult> => {
  const before = sent.length;
  const result = quiz.start(input);
  if (sent.length > before) reply(true);
  return result;
};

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
  begin(start);
  for (const a of answers) quiz.handleAnswer(a);
};

describe("問題ごとの制限時間", () => {
  const SHORT = { ...START, seconds: 15 };

  it("その問題の秒数を、サーバーへの制限時間と、画面の締め切りと、操作窓の状態に使う", () => {
    begin(SHORT);
    expect(sent).toEqual([
      { type: "quiz-open", quizId: QUIZ_ID, durationMs: 15_000, choiceCount: 4 },
    ]);
    expect(lastView()).toMatchObject({ closesAt: 1_000_000 + 15_000 });
    expect(lastState()).toMatchObject({ durationMs: 15_000, closesAt: 1_000_000 + 15_000 });
  });

  it("締め切りの猶予のあとに、その秒数で閉じる", () => {
    begin(SHORT);
    vi.advanceTimersByTime(15_000 + QUIZ_CLOSE_GRACE_MS - 1);
    expect(closeMessage()).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(closeMessage()).toBeDefined();
  });

  it("採点は、その秒数を過ぎた答えを数えない", () => {
    begin(SHORT);
    quiz.handleAnswer(answer("late", "B", 16_000));
    quiz.handleAnswer(answer("ok", "B", 14_000));
    quiz.closeNow();
    expect(closeMessage()).toMatchObject({
      results: [expect.objectContaining({ userId: "ok", rank: 1 })],
    });
  });
});

describe("出題を始める", () => {
  it("サーバーへ ID と制限時間と選択肢の数だけを送り、オーバーレイには問題文と選択肢と締め切りを出す。正解はどこにも出ない", async () => {
    expect(await begin(START)).toEqual({ ok: true });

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
    ["入力が不正", () => begin({ ...START, choices: ["1"] }), "2 to 4 choices"],
    [
      "つながっていない",
      () => {
        connected = false;
        return begin(START);
      },
      "Connect",
    ],
    [
      "サーバーへ送れない",
      () => {
        sendOk = false;
        return begin(START);
      },
      "server",
    ],
  ])("%s ときは始めず、理由を返す", async (_label, run, message) => {
    const result = await run();
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toContain(message);
    expect(lastStateOrIdle()).toEqual({ kind: "idle" });
    expect(sent).toEqual([]);
  });

  it("2 択は、選択肢の数 2 を送り、オーバーレイにも 2 つだけ渡す", () => {
    begin({ question: "q", choices: ["はい", "いいえ"], correct: "B" });
    expect(sent).toEqual([
      { type: "quiz-open", quizId: QUIZ_ID, durationMs: QUIZ_DURATION_MS, choiceCount: 2 },
    ]);
    expect(lastView()).toMatchObject({ phase: "open", choices: ["はい", "いいえ"] });
  });

  it("出題中は、もう 1 つ始められない", async () => {
    await begin(START);
    const second = await begin(START);
    expect(second).toEqual({ ok: false, message: mainDictionaries.en.quizAlreadyOpen });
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
    begin(START);
    quiz.handleAnswer(answer("a", "A"));
    quiz.handleAnswer(answer("a", "B", 2000));
    quiz.handleAnswer(answer("b", "A", 1000, "other-quiz-id"));
    quiz.handleAnswer(answer("c", "C"));
    expect(lastState()).toMatchObject({ kind: "open", answerCount: 2 });
  });

  it("答えが届くたびに、オーバーレイへ観客 (人ごとの番号と今の選択肢) を出し直す。名前も ID も載せない", () => {
    begin(START);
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
    begin(START);
    quiz.handleAnswer(answer("alice", "A"));
    expect(quiz.overlayEvent()).toMatchObject({
      type: "quiz",
      view: { phase: "open", crowd: [{ key: 0, choice: "A" }] },
    });
  });

  it("選び直しは、締め切りの採点で最後の答えと最後の時間になる", () => {
    begin(START);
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
    begin(START);
    expect(lastView()).toMatchObject({ phase: "open", notAnswered: 5 });

    quiz.handleAnswer(answer("alice", "A"));
    quiz.handleAnswer(answer("bob", "B"));
    expect(lastView()).toMatchObject({ notAnswered: 3 });
    // 選び直しでは、答えていない人は増えも減りもしない。
    quiz.handleAnswer(answer("alice", "C", 3000));
    expect(lastView()).toMatchObject({ notAnswered: 3 });
  });

  it("出題中に人数が変わったら、答えは変わらないまま画面だけを出し直す。変わらなければ出し直さない", () => {
    begin(START);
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
    begin(START);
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
    begin(START);
    expect(quiz.overlayEvent()).toMatchObject({ view: { notAnswered: 3 } });
    quiz.closeNow();
    quiz.reset();
    begin(START);
    expect(lastView()).toMatchObject({ notAnswered: 0 });
  });
});

describe("選択肢の数の外の答え", () => {
  it("2 択で C が届いても (選択肢の数を知らない古いサーバー経由など) 数えない", () => {
    begin({ question: "q", choices: ["はい", "いいえ"], correct: "B" });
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
    begin(START);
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

  it("発表や順位の表示中でも、次の出題を始められる", async () => {
    finishOne();
    expect((await begin(START)).ok).toBe(true);
    expect(lastState()).toMatchObject({ kind: "open" });
    vi.advanceTimersByTime(QUIZ_REVEAL_MS);
    expect(lastState()).toMatchObject({ kind: "open" });
  });

  it("ルームを離れたら成績も出題も消える", () => {
    finishOne();
    begin(START);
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
    begin(START);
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
    begin(START);
    sendOk = false;
    quiz.closeNow();
    vi.advanceTimersByTime(QUIZ_REVEAL_MS);
    expect(lastNotice()).not.toBeNull();

    sendOk = true;
    begin(START);
    expect(lastNotice()).toBeNull();
  });

  it("ルームを離れたら、お知らせも消える", () => {
    begin(START);
    sendOk = false;
    quiz.closeNow();
    quiz.reset();
    expect(lastNotice()).toBeNull();
  });

  it("お知らせは、操作窓が読み込み直したときの初期イベントにも含まれる", () => {
    begin(START);
    sendOk = false;
    quiz.closeNow();
    expect(quiz.controlEvents()).toContainEqual({
      type: "quiz-notice",
      message: "Couldn't send the results to phones. The connection was down.",
    });
  });
});

describe("受理を待つ", () => {
  const pendingStart = () => {
    const result = quiz.start(START);
    // 返事は別の順で届くことがある。解決したかは、あとで見る。
    let settled: QuizOpenResult | undefined;
    void result.then((value) => (settled = value));
    return { result, settled: () => settled };
  };
  /** 画面 (オーバーレイ) は動かさない。操作窓は、待っているあいだだけ opening、終わったら idle。 */
  const untouched = (state: "idle" | "opening" = "idle") => {
    expect(lastStateOrIdle()).toEqual({ kind: state });
    expect(quiz.overlayEvent()).toBeNull();
    expect(overlay).toEqual([]);
  };

  it("送っただけでは、操作窓もオーバーレイも動かさず、締め切りのタイマーも始めない。受理が届いて初めて、送った時刻から数えて出す", async () => {
    const { result, settled } = pendingStart();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent.filter((m) => m.type === "quiz-open")).toHaveLength(1);
    expect(settled()).toBeUndefined();
    untouched("opening");
    expect(vi.getTimerCount()).toBe(1);

    reply(true);
    expect(await result).toEqual({ ok: true });
    expect(lastView()).toMatchObject({ phase: "open", closesAt: 1_000_000 + QUIZ_DURATION_MS });
    expect(lastState()).toMatchObject({ kind: "open", closesAt: 1_000_000 + QUIZ_DURATION_MS });
    vi.advanceTimersByTime(QUIZ_DURATION_MS + QUIZ_CLOSE_GRACE_MS);
    expect(closeMessage()).toBeDefined();
  });

  it("受理が届くまで、前の表示のタイマーも知らせも消さない。受理で、前の発表のタイマーを解き、知らせを消す", async () => {
    await begin(START);
    sendOk = false;
    quiz.closeNow();
    sendOk = true;
    expect(lastNotice()).not.toBeNull();
    expect(lastState()).toEqual({ kind: "revealed" });

    const result = quiz.start(START);
    expect(lastNotice()).not.toBeNull();
    // 受理を待つあいだに、前の発表の表示が消える時間が来ても、待ちは影響しない。
    vi.advanceTimersByTime(QUIZ_OPEN_ACK_TIMEOUT_MS - 1_000);
    reply(true);
    expect(await result).toEqual({ ok: true });
    expect(lastNotice()).toBeNull();
    vi.advanceTimersByTime(QUIZ_REVEAL_MS);
    expect(lastState()).toMatchObject({ kind: "open" });
  });

  it("拒否されたら、quizOpenTooSoon で失敗し、表示も成績も動かさず、あとで受理が来ても何もしない。続けて出し直せる", async () => {
    const { result } = pendingStart();
    reply(false);
    expect(await result).toEqual({ ok: false, message: mainDictionaries.en.quizOpenTooSoon });
    untouched();
    expect(vi.getTimerCount()).toBe(0);

    reply(true);
    untouched();
    expect(await begin(START)).toEqual({ ok: true });
  });

  it("時間切れ (返事が無い) なら quizSendFailed で失敗する。そのあとに届いた受理は無視する", async () => {
    const { result } = pendingStart();
    vi.advanceTimersByTime(QUIZ_OPEN_ACK_TIMEOUT_MS - 1);
    untouched("opening");
    vi.advanceTimersByTime(1);
    expect(await result).toEqual({ ok: false, message: mainDictionaries.en.quizSendFailed });

    reply(true);
    untouched();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("接続が切れたら quizSendFailed で失敗する (待ちも時計も残さない)", async () => {
    const { result } = pendingStart();
    quiz.connectionLost();
    expect(await result).toEqual({ ok: false, message: mainDictionaries.en.quizSendFailed });
    untouched();
    expect(vi.getTimerCount()).toBe(0);
    reply(true);
    untouched();
  });

  it("外から出した知らせ (ショートカットの失敗の理由) も、ルームを離れたら消える", () => {
    quiz.notify("届きませんでした");
    expect(lastNotice()).toBe("届きませんでした");
    quiz.reset();
    expect(lastNotice()).toBeNull();
  });

  it("ルームを離れたら (reset) 失敗で解決し、そのあとの受理は無視する", async () => {
    const { result } = pendingStart();
    quiz.reset();
    const settled = await result;
    expect(settled.ok).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    reply(true);
    expect(lastStateOrIdle()).toEqual({ kind: "idle" });
    expect(lastView()).toBeNull();
  });

  it("別の出題 ID への返事は無視して、待ちを続ける", async () => {
    const { result, settled } = pendingStart();
    reply(true, "other-quiz-id");
    reply(false, "other-quiz-id");
    await vi.advanceTimersByTimeAsync(0);
    expect(settled()).toBeUndefined();
    untouched("opening");

    reply(true);
    expect(await result).toEqual({ ok: true });
  });

  it("受理待ちのあいだの start は quizAlreadyOpen で断り、何も送らず、最初の待ちを壊さない", async () => {
    const { result } = pendingStart();
    expect(await quiz.start(START)).toEqual({
      ok: false,
      message: mainDictionaries.en.quizAlreadyOpen,
    });
    expect(sent.filter((m) => m.type === "quiz-open")).toHaveLength(1);

    reply(true);
    expect(await result).toEqual({ ok: true });
  });

  it("受理で出題を開いた後の答えは、その出題に数える。受理より前の答えは数えない", async () => {
    const { result } = pendingStart();
    quiz.handleAnswer(answer("early", "B"));
    reply(true);
    await result;
    quiz.handleAnswer(answer("a", "B"));
    expect(lastState()).toMatchObject({ kind: "open", answerCount: 1 });
  });

  it("サーバーへ送れなかった出題は、待ちにしない。すぐ出し直せる", async () => {
    sendOk = false;
    expect((await quiz.start(START)).ok).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    sendOk = true;
    expect(await begin(START)).toEqual({ ok: true });
  });

  it("出題できたら、ショートカットで断られたときの知らせも消す", async () => {
    await begin(START);
    // 断った理由は、呼んだ側 (main.ts) が直接操作窓へ出すので、ここには残っていない。
    expect(control).toContainEqual({ type: "quiz-notice", message: null });
  });

  it("ルームを離れたあとは、新しいルームですぐ出せる", async () => {
    await begin(START);
    quiz.reset();
    expect(await begin(START)).toEqual({ ok: true });
  });
});

describe("受理待ちの状態 (opening)", () => {
  const states = () =>
    control.flatMap((event) => (event.type === "quiz" ? [event.state.kind] : []));
  const lastControlState = () => lastStateOrIdle();

  it("送れた時点で操作窓へ opening を流す。オーバーレイは動かさない。送れなかったときは流さない", async () => {
    sendOk = false;
    await quiz.start(START);
    expect(states()).toEqual([]);
    sendOk = true;
    void quiz.start(START);
    expect(lastControlState()).toEqual({ kind: "opening" });
    expect(overlay).toEqual([]);
    expect(quiz.controlEvents()).toContainEqual({ type: "quiz", state: { kind: "opening" } });
  });

  it("受理で open へ進む", async () => {
    const result = quiz.start(START);
    reply(true);
    await result;
    expect(lastControlState()).toMatchObject({ kind: "open" });
  });

  it.each([
    ["拒否", () => reply(false)],
    ["時間切れ", () => vi.advanceTimersByTime(QUIZ_OPEN_ACK_TIMEOUT_MS)],
    ["切断", () => quiz.connectionLost()],
  ])("%s で、いま実際に出ている画面の状態 (発表) へ戻る", async (_label, fail) => {
    await begin(START);
    quiz.closeNow();
    const result = quiz.start(START);
    expect(lastControlState()).toEqual({ kind: "opening" });
    fail();
    await result;
    expect(lastControlState()).toEqual({ kind: "revealed" });
  });

  it("待つあいだに前の発表のタイマーが切れて画面が消えたら、失敗したあとの戻り先は idle", async () => {
    await begin(START);
    quiz.closeNow();
    vi.advanceTimersByTime(QUIZ_REVEAL_MS - 3_000);
    const result = quiz.start(START);
    vi.advanceTimersByTime(2_999);
    expect(lastControlState()).toEqual({ kind: "opening" });
    expect(lastView()?.phase).toBe("revealed");
    vi.advanceTimersByTime(1);
    // 画面は消えるが、操作窓は受理待ちのまま。
    expect(lastView()).toBeNull();
    expect(lastControlState()).toEqual({ kind: "opening" });
    reply(false);
    await result;
    expect(lastControlState()).toEqual({ kind: "idle" });
  });

  it("順位を出しているときも、失敗したら ranking へ戻る", async () => {
    quiz.showSuperchatRanking([
      {
        id: "c",
        body: "x",
        direction: "rtl",
        superchatAmount: 500,
        flowSpeed: "normal",
        textSize: "medium",
        seq: 1,
        createdAt: 1,
        user: { id: "a", name: "a" },
      },
    ]);
    const result = quiz.start(START);
    reply(false);
    await result;
    expect(lastControlState()).toEqual({ kind: "ranking" });
  });

  it("受理待ちのあいだの hide・最終結果・スパチャ順位は何もしない (opening を上書きしない)", async () => {
    await begin(START);
    quiz.closeNow();
    void quiz.start(START);
    const overlayBefore = overlay.length;
    quiz.hide();
    quiz.showFinalResults();
    quiz.showSuperchatRanking([
      {
        id: "c",
        body: "x",
        direction: "rtl",
        superchatAmount: 500,
        flowSpeed: "normal",
        textSize: "medium",
        seq: 1,
        createdAt: 1,
        user: { id: "a", name: "a" },
      },
    ]);
    expect(overlay).toHaveLength(overlayBefore);
    expect(lastControlState()).toEqual({ kind: "opening" });
  });

  it("ルームを離れて捨てられた出題は、知らせるものが無い失敗 (message が null) で、知らせも残さない", async () => {
    const result = quiz.start(START);
    quiz.reset();
    expect(await result).toEqual({ ok: false, message: null });
    expect(lastControlState()).toEqual({ kind: "idle" });
    expect(quiz.controlEvents()).toContainEqual({ type: "quiz-notice", message: null });
    expect(control.some((e) => e.type === "quiz-notice" && e.message !== null)).toBe(false);
  });
});

describe("表示の締め切りは、送った時刻から数える", () => {
  it("受理が遅れても、操作窓とオーバーレイの closesAt は送った時刻 + 制限時間。自動で閉じるのは受理から数える", async () => {
    const result = quiz.start(START);
    vi.advanceTimersByTime(4_000);
    reply(true);
    await result;
    expect(lastView()).toMatchObject({ closesAt: 1_000_000 + QUIZ_DURATION_MS });
    expect(lastState()).toMatchObject({ closesAt: 1_000_000 + QUIZ_DURATION_MS });
    vi.advanceTimersByTime(QUIZ_DURATION_MS + QUIZ_CLOSE_GRACE_MS - 1);
    expect(closeMessage()).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(closeMessage()).toBeDefined();
  });
});
