import { env, evictDurableObject, runInDurableObject } from "cloudflare:test";
import {
  QUIZ_MAX_ANSWERS_PER_QUIZ,
  QUIZ_OPEN_MIN_INTERVAL_MS,
  participantEventSchema,
  type ParticipantEvent,
  type QuizChoice,
} from "@gayagaya/shared";
import * as v from "valibot";
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectHostWs, connectParticipantWs, createRoom, joinRoom, settle } from "./test-helpers";

// 閉じた接続の後始末が終わる前にファイルが終わると、テスト環境の終了処理が未完了の呼び出しを拾って警告を出す。
afterEach(() => settle(50));

const WS_POLICY_VIOLATION = 1008;
const QUIZ_ID = "quiz-0123456789";
const QUIZ_DURATION_MS = 20_000;

const open = (quizId = QUIZ_ID, durationMs = QUIZ_DURATION_MS, choiceCount?: number): string =>
  JSON.stringify({ type: "quiz-open", quizId, durationMs, choiceCount });
const close = (
  results: readonly { userId: string; rank: number; streak: number }[],
  correct: QuizChoice = "B",
  quizId = QUIZ_ID,
): string => JSON.stringify({ type: "quiz-close", quizId, correct, results });
const answer = (choice: unknown, quizId: string = QUIZ_ID): string =>
  JSON.stringify({ type: "quiz-answer", quizId, choice });

/** 参加者の接続が受け取った文字列を、クイズのイベントとして読む。 */
const eventsOf = (received: readonly string[]): ParticipantEvent[] =>
  received.map((raw) => v.parse(participantEventSchema, JSON.parse(raw)));

/** 以後の kv.put の回数を数える (出題を開くたびに 1 回書く)。 */
const countKvPuts = (roomId: string) =>
  runInDurableObject(env.ROOM.getByName(roomId), (_room, state) => {
    const counts = { kvPut: 0 };
    const { kv } = state.storage;
    const put = kv.put.bind(kv);
    kv.put = ((...args: Parameters<typeof put>) => {
      counts.kvPut += 1;
      return put(...args);
    }) as typeof kv.put;
    return counts;
  });

const setup = async () => {
  const room = await createRoom();
  const host = await connectHostWs(room);
  await host.waitForCount(1);
  return { room, host };
};

describe("出題と締め切りを送れるのはホストだけ", () => {
  it.each([
    ["quiz-open", open()],
    ["quiz-close", close([])],
  ])("参加者が %s を送ると 1008 で閉じ、ほかの参加者には何も届かない", async (_label, payload) => {
    const { room, host } = await setup();
    const impostor = await connectParticipantWs(await joinRoom(room.roomId));
    const bystander = await connectParticipantWs(await joinRoom(room.roomId));

    impostor.ws.send(payload);
    await vi.waitFor(() => expect(impostor.closeCode()).toBe(WS_POLICY_VIOLATION));
    await settle();

    expect(bystander.received).toEqual([]);
    expect(host.events).toHaveLength(1);
    host.ws.close();
    bystander.ws.close();
  });

  it("形の正しくない open は、ホストの接続を閉じる", async () => {
    const { host } = await setup();
    host.ws.send(open("bad id", 20_000));
    await vi.waitFor(() => expect(host.isClosed()).toBe(true));
  });
});

describe("参加者が受け取る出題", () => {
  it("open で、つながっている全員に残り時間と、まだ答えていないことが届く", async () => {
    const { room, host } = await setup();
    const a = await connectParticipantWs(await joinRoom(room.roomId));
    const b = await connectParticipantWs(await joinRoom(room.roomId));

    host.ws.send(open());
    await vi.waitFor(() => expect(a.received).toHaveLength(1));
    await vi.waitFor(() => expect(b.received).toHaveLength(1));

    const [event] = eventsOf(a.received);
    expect(event).toMatchObject({ type: "quiz-open", quizId: QUIZ_ID, answered: null });
    expect(event?.type === "quiz-open" && event.remainingMs).toBeGreaterThan(
      QUIZ_DURATION_MS - 2000,
    );
    expect(event?.type === "quiz-open" && event.durationMs).toBe(QUIZ_DURATION_MS);
    host.ws.close();
    a.ws.close();
    b.ws.close();
  });

  it("出題中につないだ (再読み込みした) 人には open が届き、答え済みならその選択肢も届く", async () => {
    const { room, host } = await setup();
    const session = await joinRoom(room.roomId);
    const first = await connectParticipantWs(session);
    host.ws.send(open());
    await vi.waitFor(() => expect(first.received).toHaveLength(1));
    first.ws.send(answer("C"));
    await host.waitForCount(2);

    // 再読み込み: 古い接続は新しい接続で置き換えられて閉じる。
    const reloaded = await connectParticipantWs(session);
    const newcomer = await connectParticipantWs(await joinRoom(room.roomId));
    await vi.waitFor(() => expect(reloaded.received).toHaveLength(1));
    await vi.waitFor(() => expect(newcomer.received).toHaveLength(1));

    expect(eventsOf(reloaded.received)[0]).toMatchObject({ type: "quiz-open", answered: "C" });
    expect(eventsOf(newcomer.received)[0]).toMatchObject({ type: "quiz-open", answered: null });

    // 再読み込みしても、答え済みの選択肢は重ならない。選び直しは通る。
    reloaded.ws.send(answer("C"));
    await settle();
    expect(host.events).toHaveLength(2);
    reloaded.ws.send(answer("D"));
    await host.waitForCount(3);
    host.ws.close();
    reloaded.ws.close();
    newcomer.ws.close();
  });

  it("締め切りを過ぎてからつないだ人には、close が来なくても open は届かない", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { room, host } = await setup();
      host.ws.send(open());
      await settle();
      vi.setSystemTime(Date.now() + QUIZ_DURATION_MS + 1);
      const late = await connectParticipantWs(await joinRoom(room.roomId));
      await settle();
      expect(late.received).toEqual([]);
      host.ws.close();
      late.ws.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("出題を開いていないルームでは、参加者に何も届かず、ホストにもクイズのイベントは届かない", async () => {
    const { room, host } = await setup();
    const guest = await connectParticipantWs(await joinRoom(room.roomId));
    guest.ws.send(JSON.stringify({ type: "reactions", counts: { clap: 1 } }));
    await host.waitForCount(2);
    await settle();
    expect(guest.received).toEqual([]);
    expect(host.events.map((event) => event.type)).toEqual(["snapshot", "reaction"]);
    host.ws.close();
    guest.ws.close();
  });
});

describe("選択肢の数", () => {
  it("open の choiceCount が、参加者のイベントにそのまま載る", async () => {
    const { room, host } = await setup();
    const guest = await connectParticipantWs(await joinRoom(room.roomId));
    host.ws.send(open(QUIZ_ID, QUIZ_DURATION_MS, 2));
    await vi.waitFor(() => expect(guest.received).toHaveLength(1));
    expect(eventsOf(guest.received)[0]).toMatchObject({ type: "quiz-open", choiceCount: 2 });
    host.ws.close();
    guest.ws.close();
  });

  it("choiceCount の無い open (v0.0.5 以前のアプリ) は 4 択として扱い、D も受け付ける", async () => {
    const { room, host } = await setup();
    const guest = await connectParticipantWs(await joinRoom(room.roomId));
    host.ws.send(open());
    await vi.waitFor(() => expect(guest.received).toHaveLength(1));
    expect(eventsOf(guest.received)[0]).toMatchObject({ type: "quiz-open", choiceCount: 4 });

    guest.ws.send(answer("D"));
    await host.waitForCount(2);
    expect(host.events[1]).toMatchObject({ type: "quiz-answer", choice: "D" });
    host.ws.close();
    guest.ws.close();
  });

  it("2 択のとき、範囲の外の文字 (C) の答えは黙って捨て、接続も閉じない。範囲の中の文字は通る", async () => {
    const { room, host } = await setup();
    const guest = await connectParticipantWs(await joinRoom(room.roomId));
    host.ws.send(open(QUIZ_ID, QUIZ_DURATION_MS, 2));
    await vi.waitFor(() => expect(guest.received).toHaveLength(1));

    guest.ws.send(answer("C"));
    await settle();
    expect(host.events).toHaveLength(1);
    expect(guest.closeCode()).toBeUndefined();

    // 捨てた答えは「答え済み」にならない。
    guest.ws.send(answer("B"));
    await host.waitForCount(2);
    expect(host.events[1]).toMatchObject({ type: "quiz-answer", choice: "B" });
    host.ws.close();
    guest.ws.close();
  });

  it("選択肢の数を持たない保存済みの出題 (数を書く前の版が残したもの) は、4 択として読む", async () => {
    const { room, host } = await setup();
    const stub = env.ROOM.getByName(room.roomId);
    await runInDurableObject(stub, (_room, state) => {
      const now = Date.now();
      state.storage.kv.put("quiz", {
        id: QUIZ_ID,
        openedAt: now,
        closesAt: now + QUIZ_DURATION_MS,
      });
    });
    await evictDurableObject(stub);

    const guest = await connectParticipantWs(await joinRoom(room.roomId));
    await vi.waitFor(() => expect(guest.received).toHaveLength(1));
    expect(eventsOf(guest.received)[0]).toMatchObject({ type: "quiz-open", choiceCount: 4 });
    host.ws.close();
    guest.ws.close();
  });

  it.each([1, 5, 2.5, "3"])("choiceCount が %s の open は、ホストの接続を閉じる", async (count) => {
    const { host } = await setup();
    host.ws.send(open(QUIZ_ID, QUIZ_DURATION_MS, count as number));
    await vi.waitFor(() => expect(host.isClosed()).toBe(true));
  });

  it("2 択の close で正解が範囲の外 (C) なら無視する。出題は開いたままで、あとの正しい close で閉じる", async () => {
    const { room, host } = await setup();
    const guest = await connectParticipantWs(await joinRoom(room.roomId));
    host.ws.send(open(QUIZ_ID, QUIZ_DURATION_MS, 2));
    await vi.waitFor(() => expect(guest.received).toHaveLength(1));

    host.ws.send(close([], "C"));
    await settle();
    expect(guest.received).toHaveLength(1);
    expect(host.isClosed()).toBe(false);

    host.ws.send(close([], "B"));
    await vi.waitFor(() => expect(guest.received).toHaveLength(2));
    expect(eventsOf(guest.received)[1]).toMatchObject({ type: "quiz-result", correct: "B" });
    host.ws.close();
    guest.ws.close();
  });
});

describe("参加者の答え", () => {
  it("最初の答えは、ユーザーとサーバーで測った経過時間つきでホストへ届く", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { room, host } = await setup();
      const session = await joinRoom(room.roomId, "はなこ");
      const guest = await connectParticipantWs(session);
      host.ws.send(open());
      await vi.waitFor(() => expect(guest.received).toHaveLength(1));
      vi.setSystemTime(Date.now() + 1234);

      guest.ws.send(answer("A"));
      await host.waitForCount(2);

      const event = host.events[1];
      expect(event).toMatchObject({
        type: "quiz-answer",
        quizId: QUIZ_ID,
        choice: "A",
        user: { id: session.me.user.id, name: "はなこ" },
      });
      // 経過時間はサーバーの時計で、出題から答えが届くまで (時計は進めた 1234 ミリ秒を含み、実時間の揺れ分だけずれうる)。
      const elapsedMs = event?.type === "quiz-answer" ? event.elapsedMs : -1;
      expect(elapsedMs).toBeGreaterThanOrEqual(1234);
      expect(elapsedMs).toBeLessThan(1234 + 1000);
      host.ws.close();
      guest.ws.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("答えを変えると、最新の答えが経過時間つきでホストへ届く。つなぎ直した人には最新の答えが返る", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { room, host } = await setup();
      const session = await joinRoom(room.roomId);
      const guest = await connectParticipantWs(session);
      host.ws.send(open());
      await vi.waitFor(() => expect(guest.received).toHaveLength(1));

      guest.ws.send(answer("A"));
      await host.waitForCount(2);
      vi.setSystemTime(Date.now() + 3000);
      guest.ws.send(answer("C"));
      await host.waitForCount(3);

      const [first, changed] = host.events.slice(1);
      expect(first).toMatchObject({ type: "quiz-answer", choice: "A" });
      expect(changed).toMatchObject({
        type: "quiz-answer",
        quizId: QUIZ_ID,
        choice: "C",
        user: { id: session.me.user.id },
      });
      const firstMs = first?.type === "quiz-answer" ? first.elapsedMs : -1;
      const changedMs = changed?.type === "quiz-answer" ? changed.elapsedMs : -1;
      expect(changedMs - firstMs).toBeGreaterThanOrEqual(3000);

      const reconnected = await connectParticipantWs(session);
      await vi.waitFor(() => expect(reconnected.received).toHaveLength(1));
      expect(eventsOf(reconnected.received)[0]).toMatchObject({ type: "quiz-open", answered: "C" });
      host.ws.close();
      guest.ws.close();
      reconnected.ws.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("今と同じ選択肢をもう一度送っても、ホストには届かず、拒否として数えられず、接続も閉じない", async () => {
    const { room, host } = await setup();
    const guest = await connectParticipantWs(await joinRoom(room.roomId));
    host.ws.send(open());
    await vi.waitFor(() => expect(guest.received).toHaveLength(1));

    guest.ws.send(answer("A"));
    await host.waitForCount(2);
    for (let i = 0; i < 40; i += 1) guest.ws.send(answer("A"));
    // 拒否として数えていれば、上の連投で閉じられている。
    await settle();
    expect(host.events).toHaveLength(2);
    expect(guest.closeCode()).toBeUndefined();
    host.ws.close();
    guest.ws.close();
  });

  it("選び直しを何度しても (上限の内なら) 全部ホストに届き、接続は閉じない", async () => {
    const { room, host } = await setup();
    const guest = await connectParticipantWs(await joinRoom(room.roomId));
    host.ws.send(open());
    await vi.waitFor(() => expect(guest.received).toHaveLength(1));

    const picks = Array.from({ length: 25 }, (_, i) => (i % 2 === 0 ? "A" : "B"));
    for (const pick of picks) guest.ws.send(answer(pick));
    await host.waitForCount(1 + picks.length);
    expect(
      host.events.slice(1).map((event) => event.type === "quiz-answer" && event.choice),
    ).toEqual(picks);
    expect(guest.closeCode()).toBeUndefined();
    host.ws.close();
    guest.ws.close();
  });

  it("1 つの出題で選び直せる回数には上限があり、超えた分は捨てられ、送り続ける接続は 1008 で閉じる", async () => {
    const { room, host } = await setup();
    const guest = await connectParticipantWs(await joinRoom(room.roomId));
    host.ws.send(open());
    await vi.waitFor(() => expect(guest.received).toHaveLength(1));

    for (let i = 0; i < QUIZ_MAX_ANSWERS_PER_QUIZ + 40; i += 1) {
      guest.ws.send(answer(i % 2 === 0 ? "A" : "B"));
    }
    await vi.waitFor(() => expect(guest.closeCode()).toBe(WS_POLICY_VIOLATION));
    expect(host.events).toHaveLength(1 + QUIZ_MAX_ANSWERS_PER_QUIZ);
    host.ws.close();
  });

  it("別の出題 ID と締め切り後の答えは、ホストに届かず、接続も閉じない", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { room, host } = await setup();
      const guest = await connectParticipantWs(await joinRoom(room.roomId));
      const late = await connectParticipantWs(await joinRoom(room.roomId));
      host.ws.send(open());
      await vi.waitFor(() => expect(guest.received).toHaveLength(1));

      guest.ws.send(answer("A"));
      await host.waitForCount(2);
      guest.ws.send(answer("A", "other-quiz-id"));
      guest.ws.send(answer("B", "other-quiz-id"));
      vi.setSystemTime(Date.now() + QUIZ_DURATION_MS);
      late.ws.send(answer("A"));
      guest.ws.send(answer("B"));
      await settle();

      expect(host.events).toHaveLength(2);
      expect(guest.closeCode()).toBeUndefined();
      expect(late.closeCode()).toBeUndefined();
      host.ws.close();
      guest.ws.close();
      late.ws.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("出題が無いときの答えも、黙って捨てられる", async () => {
    const { room, host } = await setup();
    const guest = await connectParticipantWs(await joinRoom(room.roomId));
    guest.ws.send(answer("A"));
    await settle();
    expect(host.events).toHaveLength(1);
    expect(guest.closeCode()).toBeUndefined();
    host.ws.close();
    guest.ws.close();
  });

  it.each([
    ["A から D でない選択肢", answer("E")],
    ["小文字", answer("a")],
    ["出題 ID が無い", JSON.stringify({ type: "quiz-answer", choice: "A" })],
  ])("%s は 1008 で閉じ、ホストには届かない", async (_label, payload) => {
    const { room, host } = await setup();
    host.ws.send(open());
    const guest = await connectParticipantWs(await joinRoom(room.roomId));
    await vi.waitFor(() => expect(guest.received).toHaveLength(1));
    guest.ws.send(payload);
    await vi.waitFor(() => expect(guest.closeCode()).toBe(WS_POLICY_VIOLATION));
    expect(host.events).toHaveLength(1);
    host.ws.close();
  });

  it("捨てられる答えを送り続ける接続は、連投と同じ上限で 1008 で閉じる", async () => {
    const { room, host } = await setup();
    host.ws.send(open());
    const flooder = await connectParticipantWs(await joinRoom(room.roomId));
    await vi.waitFor(() => expect(flooder.received).toHaveLength(1));
    for (let i = 0; i < 30; i += 1) flooder.ws.send(answer("A", "stale-quiz-id"));
    await vi.waitFor(() => expect(flooder.closeCode()).toBe(WS_POLICY_VIOLATION));
    expect(host.events).toHaveLength(1);
    host.ws.close();
  });
});

describe("締め切りの結果", () => {
  it("参加者は自分の結果だけを受け取る。結果の無い人は you が null で、ほかの人の情報は 1 通にも載らない", async () => {
    const { room, host } = await setup();
    const winnerSession = await joinRoom(room.roomId, "ひみつの勝者");
    const loserSession = await joinRoom(room.roomId, "ひみつの敗者");
    const winner = await connectParticipantWs(winnerSession);
    const loser = await connectParticipantWs(loserSession);
    const silent = await connectParticipantWs(await joinRoom(room.roomId));
    host.ws.send(open());
    await vi.waitFor(() => expect(silent.received).toHaveLength(1));
    winner.ws.send(answer("B"));
    loser.ws.send(answer("C"));
    await host.waitForCount(3);

    host.ws.send(close([{ userId: winnerSession.me.user.id, rank: 3, streak: 4 }]));
    for (const guest of [winner, loser, silent]) {
      await vi.waitFor(() => expect(guest.received).toHaveLength(2));
    }

    expect(eventsOf(winner.received)[1]).toEqual({
      type: "quiz-result",
      quizId: QUIZ_ID,
      correct: "B",
      you: { rank: 3, streak: 4 },
    });
    expect(eventsOf(loser.received)[1]).toEqual({
      type: "quiz-result",
      quizId: QUIZ_ID,
      correct: "B",
      you: null,
    });
    expect(eventsOf(silent.received)[1]).toMatchObject({ you: null });
    for (const frame of [...loser.received, ...silent.received]) {
      expect(frame).not.toContain(winnerSession.me.user.id);
      expect(frame).not.toContain("ひみつ");
      expect(frame).not.toContain('"rank":3');
    }
    host.ws.close();
    for (const guest of [winner, loser, silent]) guest.ws.close();
  });

  it("別の出題 ID の close は無視され、出題はそのまま続く", async () => {
    const { room, host } = await setup();
    const guest = await connectParticipantWs(await joinRoom(room.roomId));
    host.ws.send(open());
    await vi.waitFor(() => expect(guest.received).toHaveLength(1));
    host.ws.send(close([], "B", "another-quiz-id"));
    await settle();
    guest.ws.send(answer("A"));
    await host.waitForCount(2);
    expect(guest.received).toHaveLength(1);
    host.ws.close();
    guest.ws.close();
  });

  it("close のあとは答えを受け付けず、つなぎ直した人にも open は届かない", async () => {
    const { room, host } = await setup();
    const session = await joinRoom(room.roomId);
    const guest = await connectParticipantWs(session);
    host.ws.send(open());
    await vi.waitFor(() => expect(guest.received).toHaveLength(1));
    host.ws.send(close([]));
    await vi.waitFor(() => expect(guest.received).toHaveLength(2));

    guest.ws.send(answer("A"));
    const again = await connectParticipantWs(session);
    await settle();
    expect(host.events).toHaveLength(1);
    expect(again.received).toEqual([]);
    host.ws.close();
    again.ws.close();
  });
});

describe("出題の状態は休止から戻っても残り、答えごとの書き込みはしない", () => {
  it("休止 (evict) のあとも、答え済みの人は同じ選択肢を重ねず、選び直しは受け付け、未回答の人も答えられる", async () => {
    const { room, host } = await setup();
    const answeredSession = await joinRoom(room.roomId);
    const freshSession = await joinRoom(room.roomId);
    const answered = await connectParticipantWs(answeredSession);
    const fresh = await connectParticipantWs(freshSession);
    host.ws.send(open());
    await vi.waitFor(() => expect(fresh.received).toHaveLength(1));
    answered.ws.send(answer("A"));
    await host.waitForCount(2);

    await evictDurableObject(env.ROOM.getByName(room.roomId));

    answered.ws.send(answer("A"));
    answered.ws.send(answer("B"));
    await host.waitForCount(3);
    fresh.ws.send(answer("D"));
    await host.waitForCount(4);
    await settle();
    expect(
      host.events.slice(1).map((event) => event.type === "quiz-answer" && event.choice),
    ).toEqual(["A", "B", "D"]);
    host.ws.close();
    answered.ws.close();
    fresh.ws.close();
  });

  it("休止のあとにつなぎ直しても、古い接続が残っていれば答え済みを引き継ぎ、同じ選択肢は重ならず、選び直しは通る", async () => {
    const { room, host } = await setup();
    const session = await joinRoom(room.roomId);
    const first = await connectParticipantWs(session);
    host.ws.send(open());
    await vi.waitFor(() => expect(first.received).toHaveLength(1));
    first.ws.send(answer("C"));
    await host.waitForCount(2);

    await evictDurableObject(env.ROOM.getByName(room.roomId));
    const reconnected = await connectParticipantWs(session);
    await vi.waitFor(() => expect(reconnected.received).toHaveLength(1));
    expect(eventsOf(reconnected.received)[0]).toMatchObject({ type: "quiz-open", answered: "C" });

    reconnected.ws.send(answer("C"));
    await settle();
    expect(host.events).toHaveLength(2);
    reconnected.ws.send(answer("D"));
    await host.waitForCount(3);
    host.ws.close();
    reconnected.ws.close();
  });

  it("休止のあとの close でも、結果が届く", async () => {
    const { room, host } = await setup();
    const session = await joinRoom(room.roomId);
    const guest = await connectParticipantWs(session);
    host.ws.send(open());
    await vi.waitFor(() => expect(guest.received).toHaveLength(1));

    await evictDurableObject(env.ROOM.getByName(room.roomId));
    host.ws.send(close([{ userId: session.me.user.id, rank: 1, streak: 1 }]));

    await vi.waitFor(() => expect(guest.received).toHaveLength(2));
    expect(eventsOf(guest.received)[1]).toMatchObject({ you: { rank: 1, streak: 1 } });
    host.ws.close();
    guest.ws.close();
  });

  it("100 人が答えても、ストレージへの書き込みは出題 1 回あたり open の 1 回と close の 1 回だけ", async () => {
    const { room, host } = await setup();
    const stub = env.ROOM.getByName(room.roomId);
    const writes = await runInDurableObject(stub, (_room, state) => {
      const counts = { kvPut: 0, kvDelete: 0, sql: 0 };
      const { kv, sql } = state.storage;
      const put = kv.put.bind(kv);
      const del = kv.delete.bind(kv);
      const exec = sql.exec.bind(sql);
      kv.put = ((...args: Parameters<typeof put>) => {
        counts.kvPut += 1;
        return put(...args);
      }) as typeof kv.put;
      kv.delete = ((...args: Parameters<typeof del>) => {
        counts.kvDelete += 1;
        return del(...args);
      }) as typeof kv.delete;
      sql.exec = ((...args: Parameters<typeof exec>) => {
        counts.sql += 1;
        return exec(...args);
      }) as typeof sql.exec;
      return counts;
    });

    const guests: Awaited<ReturnType<typeof connectParticipantWs>>[] = [];
    for (let i = 0; i < 100; i += 1) {
      guests.push(await connectParticipantWs(await joinRoom(room.roomId)));
    }
    host.ws.send(open());
    await vi.waitFor(() => expect(guests[99]?.received).toHaveLength(1));
    for (const guest of guests) guest.ws.send(answer("A"));
    await host.waitForCount(101);
    host.ws.send(close([]));
    await vi.waitFor(() => expect(guests[99]?.received).toHaveLength(2));

    expect(writes).toEqual({ kvPut: 1, kvDelete: 1, sql: 0 });
    host.ws.close();
    for (const guest of guests) guest.ws.close();
  }, 60_000);
});

describe("0.0.2 のホストアプリ", () => {
  it("出題を開かないホストは、参加者の人数にかかわらず、クイズのイベントを受け取らない", async () => {
    const { room, host } = await setup();
    const guest = await connectParticipantWs(await joinRoom(room.roomId));
    guest.ws.send(answer("A"));
    guest.ws.send(JSON.stringify({ type: "reactions", counts: { heart: 1 } }));
    await host.waitForCount(2);
    await settle();
    expect(host.events.map((event) => event.type)).toEqual(["snapshot", "reaction"]);
    host.ws.close();
    guest.ws.close();
  });
});

describe("出題を開く間隔", () => {
  it("前の出題を開いてから最小の間隔より早い open は捨てる。参加者には届かず、書き込みも増えず、ホストの接続も閉じない", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { room, host } = await setup();
      const writes = await countKvPuts(room.roomId);
      const guest = await connectParticipantWs(await joinRoom(room.roomId));
      host.ws.send(open("quiz-first-0001"));
      await vi.waitFor(() => expect(guest.received).toHaveLength(1));

      // 実時間の揺れ (数十ミリ秒) を見込んで、間隔の半分だけ進める。
      vi.setSystemTime(Date.now() + QUIZ_OPEN_MIN_INTERVAL_MS / 2);
      host.ws.send(open("quiz-second-001"));
      await settle();

      expect(guest.received).toHaveLength(1);
      expect(writes.kvPut).toBe(1);
      expect(host.isClosed()).toBe(false);
      // 無視した open は、今の出題を置き換えない: 最初の出題の答えが通る。
      guest.ws.send(answer("A", "quiz-first-0001"));
      await host.waitForCount(2);
      host.ws.close();
      guest.ws.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("間隔を過ぎた open は受け付け、置き換える", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { room, host } = await setup();
      const writes = await countKvPuts(room.roomId);
      const guest = await connectParticipantWs(await joinRoom(room.roomId));
      host.ws.send(open("quiz-first-0001"));
      await vi.waitFor(() => expect(guest.received).toHaveLength(1));

      vi.setSystemTime(Date.now() + QUIZ_OPEN_MIN_INTERVAL_MS);
      host.ws.send(open("quiz-second-001"));
      await vi.waitFor(() => expect(guest.received).toHaveLength(2));

      expect(eventsOf(guest.received)[1]).toMatchObject({ quizId: "quiz-second-001" });
      expect(writes.kvPut).toBe(2);
      host.ws.close();
      guest.ws.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("close で出題を閉じたあとでも、間隔より早い open は無視する (出題の記録が無くても、メモリが覚えている)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { room, host } = await setup();
      const guest = await connectParticipantWs(await joinRoom(room.roomId));
      host.ws.send(open("quiz-first-0001"));
      await vi.waitFor(() => expect(guest.received).toHaveLength(1));
      host.ws.send(close([], "B", "quiz-first-0001"));
      await vi.waitFor(() => expect(guest.received).toHaveLength(2));

      host.ws.send(open("quiz-second-001"));
      await settle();
      expect(guest.received).toHaveLength(2);

      vi.setSystemTime(Date.now() + QUIZ_OPEN_MIN_INTERVAL_MS);
      host.ws.send(open("quiz-third-0001"));
      await vi.waitFor(() => expect(guest.received).toHaveLength(3));
      host.ws.close();
      guest.ws.close();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("quiz-open への返事", () => {
  it("受理したら、送ってきた接続にだけ accepted: true を返す。参加者にも、ほかのホストの接続にも送らない", async () => {
    const { room, host } = await setup();
    const otherHost = await connectHostWs(room);
    await otherHost.waitForCount(1);
    const guest = await connectParticipantWs(await joinRoom(room.roomId));

    host.ws.send(open());
    await vi.waitFor(() => expect(host.openResults).toHaveLength(1));
    await vi.waitFor(() => expect(guest.received).toHaveLength(1));
    await settle();

    expect(host.openResults).toEqual([
      { type: "quiz-open-result", quizId: QUIZ_ID, accepted: true },
    ]);
    expect(otherHost.openResults).toEqual([]);
    expect(guest.received.every((raw) => !raw.includes("quiz-open-result"))).toBe(true);
    host.ws.close();
    otherHost.ws.close();
    guest.ws.close();
  });

  it("返事は、参加者の最初の答えがホストへ中継されるより先に届く", async () => {
    const { room, host } = await setup();
    const guest = await connectParticipantWs(await joinRoom(room.roomId));

    host.ws.send(open());
    await vi.waitFor(() => expect(guest.received).toHaveLength(1));
    guest.ws.send(answer("A"));
    await host.waitForCount(2);

    const types = host.sequence.map((event) => event.type);
    expect(types.indexOf("quiz-open-result")).toBeGreaterThanOrEqual(0);
    expect(types.indexOf("quiz-open-result")).toBeLessThan(types.indexOf("quiz-answer"));
    host.ws.close();
    guest.ws.close();
  });

  it("早すぎる open には accepted: false を返し、接続は閉じず、書き込みも配信もしない", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { room, host } = await setup();
      const writes = await countKvPuts(room.roomId);
      const guest = await connectParticipantWs(await joinRoom(room.roomId));
      host.ws.send(open("quiz-first-0001"));
      await vi.waitFor(() => expect(host.openResults).toHaveLength(1));

      vi.setSystemTime(Date.now() + QUIZ_OPEN_MIN_INTERVAL_MS / 2);
      host.ws.send(open("quiz-second-001"));
      await vi.waitFor(() => expect(host.openResults).toHaveLength(2));

      expect(host.openResults[1]).toEqual({
        type: "quiz-open-result",
        quizId: "quiz-second-001",
        accepted: false,
      });
      expect(host.isClosed()).toBe(false);
      expect(writes.kvPut).toBe(1);
      expect(guest.received).toHaveLength(1);
      host.ws.close();
      guest.ws.close();
    } finally {
      vi.useRealTimers();
    }
  });
});
