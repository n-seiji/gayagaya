import {
  PARTICIPANT_SOCKET_REPLACED_CLOSE_CODE,
  participantEventSchema,
  type ParticipantEvent,
  type ParticipantMessage,
  type QuizChoice,
} from "@gayagaya/shared";
import * as v from "valibot";
import type { ReactionCounts } from "./reactionBatch";

/** 再接続の待ち時間の最初と上限 (ミリ秒)。接続のたびに Worker と Durable Object のリクエストを 1 つずつ使うので、叩き続けない。 */
const RECONNECT_BASE_MS = 1000;
const RECONNECT_CAP_MS = 30_000;
/** 開かないまま (または開いてすぐ) 閉じる接続をこの回数続けたら、自動の再接続を止める。画面に戻る・回線が戻ると再開する。 */
const MAX_FAILED_ATTEMPTS = 10;
/** この時間つながっていたら、安定していたとして失敗の数を 0 に戻す。 */
const STABLE_OPEN_MS = 10_000;

const WS_CLOSE_GOING_AWAY = 1001;
const WS_CLOSE_POLICY_VIOLATION = 1008;
const WS_CLOSE_NORMAL = 1000;
/** 再接続しても同じ結果になる閉じ方 (ルームの期限切れ、サーバーが断った)。 */
const FINAL_CLOSE_CODES: ReadonlySet<number> = new Set([
  WS_CLOSE_GOING_AWAY,
  WS_CLOSE_POLICY_VIOLATION,
]);

export type CloseDecision =
  | Readonly<{ action: "stop" }>
  | Readonly<{ action: "pause" }>
  | Readonly<{ action: "retry"; delayMs: number; failedAttempts: number }>;

/** 参加者の WebSocket の URL。ページと同じオリジンで、https なら wss。 */
export const participantSocketUrl = (
  roomId: string,
  location: Readonly<{ protocol: string; host: string }>,
): string =>
  `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/api/rooms/${encodeURIComponent(roomId)}/participant/ws`;

/**
 * 失敗の回数に応じた待ち時間。倍々に増やして上限で止め、半分は揺らす。会場の全員が同じ瞬間に切れても、
 * 同時につなぎ直さないため。揺らす幅を全体にしない (0 に近い値を出さない) のは、叩き続けないため。
 */
export const reconnectDelayMs = (failedAttempts: number, random: number): number => {
  const ceiling = Math.min(RECONNECT_CAP_MS, RECONNECT_BASE_MS * 2 ** failedAttempts);
  return Math.round(ceiling / 2 + (ceiling / 2) * random);
};

/** 接続が閉じたとき、再接続するか。`openMs` は開いていた時間 (開かなかったら 0)。 */
export const decideAfterClose = (
  input: Readonly<{ code: number; failedAttempts: number; openMs: number; random: number }>,
): CloseDecision => {
  if (FINAL_CLOSE_CODES.has(input.code)) return { action: "stop" };
  // 同じ人の別のタブに接続を取られた。すぐ取り返すと 2 つのタブが奪い合うので、画面に戻ったときに取り返す。
  if (input.code === PARTICIPANT_SOCKET_REPLACED_CLOSE_CODE) return { action: "pause" };
  const failedAttempts = input.openMs >= STABLE_OPEN_MS ? 0 : input.failedAttempts;
  if (failedAttempts >= MAX_FAILED_ATTEMPTS) return { action: "pause" };
  return {
    action: "retry",
    delayMs: reconnectDelayMs(failedAttempts, input.random),
    failedAttempts: failedAttempts + 1,
  };
};

/** サーバーから届いた文字列 (WebSocket の境界) を検証する。通らないものは null。 */
export const parseParticipantEvent = (raw: string): ParticipantEvent | null => {
  try {
    const result = v.safeParse(participantEventSchema, JSON.parse(raw));
    return result.success ? result.output : null;
  } catch {
    return null;
  }
};

export type ParticipantSocketHandlers = Readonly<{
  onEvent: (event: ParticipantEvent) => void;
  /** 送れる状態になった・ならなくなったとき。画面が「つながっていない」を見せるために使う。 */
  onOpenChange: (open: boolean) => void;
}>;

export type ParticipantSocket = Readonly<{
  /** いま送れる状態か。 */
  isOpen: () => boolean;
  /** クイズの答えを送る。送れたら true。閉じているときは送らず false (呼び出し側が「答えた」ことにしない)。 */
  sendQuizAnswer: (quizId: string, choice: QuizChoice) => boolean;
  /** 開いているときだけ送る。閉じているときは何もしない (呼び出し側が持ち越す)。 */
  sendReactions: (counts: ReactionCounts) => void;
  /** 退出などで、以降は再接続せずに閉じる。 */
  close: () => void;
}>;

/**
 * 参加者の WebSocket。開いたらすぐ接続し、切れたら間隔を空けて、回数を限って再接続する。
 * サーバーから届くのはクイズのイベントだけ。形を確かめて、通ったものを渡す。
 */
export const createParticipantSocket = (
  roomId: string,
  handlers: ParticipantSocketHandlers,
): ParticipantSocket => {
  let socket: WebSocket | undefined;
  let retryTimer: number | undefined;
  let failedAttempts = 0;
  let openedAt: number | undefined;
  let closedForGood = false;
  let paused = false;

  const connect = (): void => {
    const ws = new WebSocket(participantSocketUrl(roomId, window.location));
    socket = ws;
    ws.addEventListener("open", () => {
      openedAt = Date.now();
      handlers.onOpenChange(true);
    });
    ws.addEventListener("message", (event) => {
      if (socket !== ws || typeof event.data !== "string") return;
      const parsed = parseParticipantEvent(event.data);
      if (parsed) handlers.onEvent(parsed);
      else console.warn("読めないメッセージを捨てました");
    });
    ws.addEventListener("close", (event) => {
      if (socket !== ws) return;
      socket = undefined;
      handlers.onOpenChange(false);
      const openMs = openedAt === undefined ? 0 : Date.now() - openedAt;
      openedAt = undefined;
      onClose(event.code, openMs);
    });
  };

  const onClose = (code: number, openMs: number): void => {
    if (closedForGood) return;
    const decision = decideAfterClose({ code, failedAttempts, openMs, random: Math.random() });
    if (decision.action === "stop") {
      console.warn(`リアクションの接続を閉じました (code ${code})`);
      closedForGood = true;
    } else if (decision.action === "pause") {
      console.warn(`リアクションの接続を止めました (code ${code})。画面に戻ると再開します`);
      paused = true;
    } else {
      failedAttempts = decision.failedAttempts;
      retryTimer = window.setTimeout(connect, decision.delayMs);
    }
  };

  const resume = (): void => {
    if (!paused || closedForGood || document.visibilityState === "hidden") return;
    paused = false;
    failedAttempts = 0;
    connect();
  };
  window.addEventListener("online", resume);
  document.addEventListener("visibilitychange", resume);

  connect();

  return {
    isOpen: () => socket?.readyState === WebSocket.OPEN,
    sendQuizAnswer: (quizId, choice) => {
      if (socket?.readyState !== WebSocket.OPEN) return false;
      const message: ParticipantMessage = { type: "quiz-answer", quizId, choice };
      socket.send(JSON.stringify(message));
      return true;
    },
    sendReactions: (counts) => {
      if (socket?.readyState !== WebSocket.OPEN) return;
      const message: ParticipantMessage = { type: "reactions", counts };
      socket.send(JSON.stringify(message));
    },
    close: () => {
      closedForGood = true;
      window.clearTimeout(retryTimer);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
      socket?.close(WS_CLOSE_NORMAL);
      socket = undefined;
      handlers.onOpenChange(false);
    },
  };
};
