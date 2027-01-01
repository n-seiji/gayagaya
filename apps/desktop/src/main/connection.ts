import {
  serverEventSchema,
  wsTicketResponseSchema,
  WS_PING,
  WS_PONG,
  type HostMessage,
  type ServerEvent,
} from "@gayagaya/shared";
import * as v from "valibot";

export type ConnectionStatus = "connecting" | "connected" | "disconnected";

const INITIAL_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30000;
/** サーバーがルームの期限切れで接続を閉じるときの close コード。 */
const WS_CLOSE_GOING_AWAY = 1001;
const WS_OPEN = 1;
/** ping を送る間隔。NAT の無通信タイムアウトより短くしたい。 */
const PING_INTERVAL_MS = 20_000;
/** ping に何も返らず、切れたとみなすまでの時間。 */
const PONG_TIMEOUT_MS = 10_000;

/** 次回の再接続までの間隔 (ミリ秒)。1 秒から倍にし、最大 30 秒で止まる (設計書 8.4)。 */
export const nextBackoffMs = (currentMs: number): number =>
  currentMs <= 0 ? INITIAL_BACKOFF_MS : Math.min(currentMs * 2, MAX_BACKOFF_MS);

const hostPath = (roomId: string, leaf: string): string =>
  `/api/rooms/${encodeURIComponent(roomId)}/host/${leaf}`;

/** ticket を取る URL。 */
export const ticketUrl = (serverUrl: string, roomId: string): string =>
  new URL(hostPath(roomId, "ws-ticket"), serverUrl).href;

/** WebSocket の接続先 (http→ws、https→wss)。 */
export const socketUrl = (serverUrl: string, roomId: string, ticket: string): string => {
  const url = new URL(hostPath(roomId, "ws"), serverUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("ticket", ticket);
  return url.href;
};

/** 受信した生データ (WebSocket の境界) を検証する。通らないものは記録して null にする。 */
export const parseServerEvent = (raw: string): ServerEvent | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    console.error("JSON として読めないメッセージを捨てました");
    return null;
  }
  const result = v.safeParse(serverEventSchema, parsed);
  if (!result.success) {
    console.error("検証に落ちたメッセージを捨てました", result.issues[0]?.message);
    return null;
  }
  return result.output;
};

export type ConnectionConfig = Readonly<{
  serverUrl: string;
  roomId: string;
  hostKey: string;
}>;

export type HostConnectionHandlers = Readonly<{
  onEvent: (event: ServerEvent) => void;
  onStatus: (status: ConnectionStatus) => void;
  /** 鍵が合わない (ticket が 401)。再接続しない。 */
  onUnauthorized: () => void;
  /** ルームが無い (ticket が 404、または 1001 で閉じられた)。再接続しない。 */
  onGone: () => void;
}>;

/**
 * ホスト用 WebSocket の接続と再接続を main プロセスで持つ (設計書 8.1、8.4)。
 * 再接続のたびに ticket を取り直す。鍵はこのクラスの外へ出さない。
 */
export class HostConnection {
  private socket: WebSocket | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private pongTimer: ReturnType<typeof setTimeout> | undefined;
  private backoffMs = 0;
  private generation = 0;
  private config: ConnectionConfig | undefined;

  constructor(private readonly handlers: HostConnectionHandlers) {}

  /** 設定で接続し直す。古い接続と再接続の予約は捨てる。 */
  start(config: ConnectionConfig): void {
    this.reset();
    this.config = config;
    void this.connect(this.generation);
  }

  /** 接続と再接続を止める。 */
  stop(): void {
    this.reset();
    this.config = undefined;
  }

  /** メッセージを送る。つながっていなければ false。 */
  send(message: HostMessage): boolean {
    if (this.socket?.readyState !== WS_OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  private reset(): void {
    this.generation += 1;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.stopHeartbeat();
    this.backoffMs = 0;
    this.socket?.close();
    this.socket = undefined;
  }

  private stopHeartbeat(): void {
    clearInterval(this.pingTimer);
    clearTimeout(this.pongTimer);
    this.pingTimer = undefined;
    this.pongTimer = undefined;
  }

  private scheduleRetry(generation: number): void {
    this.backoffMs = nextBackoffMs(this.backoffMs);
    this.handlers.onStatus("disconnected");
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if (generation === this.generation) void this.connect(generation);
    }, this.backoffMs);
  }

  /** ticket を取る。取れなければ null (理由に応じた通知か再接続の予約は済ませてある)。 */
  private async fetchTicket(config: ConnectionConfig, generation: number): Promise<string | null> {
    try {
      const response = await fetch(ticketUrl(config.serverUrl, config.roomId), {
        method: "POST",
        headers: { Authorization: `Bearer ${config.hostKey}` },
      });
      if (generation !== this.generation) return null;
      if (response.status === 401) {
        this.handlers.onUnauthorized();
        return null;
      }
      if (response.status === 404) {
        this.handlers.onGone();
        return null;
      }
      if (!response.ok) throw new Error(`Getting the ws-ticket failed: HTTP ${response.status}`);
      return v.parse(wsTicketResponseSchema, await response.json()).ticket;
    } catch (error) {
      if (generation !== this.generation) return null;
      console.error(error);
      this.scheduleRetry(generation);
      return null;
    }
  }

  private async connect(generation: number): Promise<void> {
    const config = this.config;
    if (!config) return;
    this.handlers.onStatus("connecting");
    const ticket = await this.fetchTicket(config, generation);
    if (ticket === null || generation !== this.generation) return;
    this.openSocket(socketUrl(config.serverUrl, config.roomId, ticket), generation);
  }

  private openSocket(url: string, generation: number): void {
    const socket = new WebSocket(url);
    this.socket = socket;
    const isCurrent = (): boolean => generation === this.generation && this.socket === socket;
    // 古いサーバーは ping に答えないので、pong を一度でも受けた接続にだけ、無応答で切る判定を使う。
    let pongSeen = false;
    socket.addEventListener("open", () => {
      if (!isCurrent()) return;
      this.backoffMs = 0;
      this.handlers.onStatus("connected");
      this.pingTimer = setInterval(() => {
        socket.send(WS_PING);
        if (!pongSeen || this.pongTimer !== undefined) return;
        this.pongTimer = setTimeout(() => {
          // 半開きの接続は close が来ないので、待たずに捨てて取り直す。
          this.stopHeartbeat();
          this.socket = undefined;
          socket.close();
          this.scheduleRetry(generation);
        }, PONG_TIMEOUT_MS);
      }, PING_INTERVAL_MS);
    });
    socket.addEventListener("message", (message) => {
      if (!isCurrent()) return;
      clearTimeout(this.pongTimer);
      this.pongTimer = undefined;
      if (message.data === WS_PONG) {
        pongSeen = true;
        return;
      }
      const event = parseServerEvent(String(message.data));
      if (event) this.handlers.onEvent(event);
    });
    socket.addEventListener("close", (event) => {
      if (!isCurrent()) return;
      this.stopHeartbeat();
      this.socket = undefined;
      if (event.code === WS_CLOSE_GOING_AWAY) this.handlers.onGone();
      else this.scheduleRetry(generation);
    });
    socket.addEventListener("error", (error) => {
      if (generation === this.generation) console.error("WebSocket のエラー", error);
    });
  }
}
