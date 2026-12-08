import { serverEventSchema, type ServerEvent } from "@nico-dou/shared";
import * as v from "valibot";
import type { ConnectionStatus } from "../shared/types";

export type { ConnectionStatus };

const INITIAL_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30000;

/** 次回の再接続までの間隔 (ミリ秒)。1 秒から倍にし、最大 30 秒で止まる (設計書 8.4)。 */
export const nextBackoffMs = (currentMs: number): number =>
  currentMs <= 0 ? INITIAL_BACKOFF_MS : Math.min(currentMs * 2, MAX_BACKOFF_MS);

/** サーバー URL の末尾の空白とスラッシュを取り除く。 */
const normalizeServerUrl = (serverUrl: string): string => serverUrl.trim().replace(/\/+$/, "");

/** サーバー URL とチケットから WebSocket の接続先を作る (http→ws、https→wss)。 */
export const buildWsUrl = (serverUrl: string, ticket: string): string => {
  const url = new URL(normalizeServerUrl(serverUrl));
  if (url.protocol === "http:") url.protocol = "ws:";
  else if (url.protocol === "https:") url.protocol = "wss:";
  else if (url.protocol !== "ws:" && url.protocol !== "wss:") {
    throw new Error(`サーバー URL のスキームが不正です: ${url.protocol}`);
  }
  url.pathname = "/api/host/ws";
  url.search = "";
  url.hash = "";
  url.searchParams.set("ticket", ticket);
  return url.toString();
};

/** 受信した生データ (WebSocket の境界) を検証する。落ちたものは null にして捨てる (設計書 6.3)。 */
export const parseServerEvent = (raw: string): ServerEvent | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = v.safeParse(serverEventSchema, parsed);
  return result.success ? result.output : null;
};

const wsTicketResponseSchema = v.object({ ticket: v.string() });

/** `POST /api/host/ws-ticket` の応答から ticket を取り出す (境界の検証)。 */
export const parseWsTicket = (value: unknown): string | null => {
  const result = v.safeParse(wsTicketResponseSchema, value);
  return result.success && result.output.ticket ? result.output.ticket : null;
};

export type ConnectionConfig = Readonly<{
  serverUrl: string;
  hostToken: string;
}>;

export type HostConnectionHandlers = Readonly<{
  onEvent: (event: ServerEvent) => void;
  onStatus: (status: ConnectionStatus) => void;
}>;

/**
 * ホスト用 WebSocket の接続と再接続を main プロセスで持つ (設計書 8.1、8.4)。
 * 再接続のたびにチケットを取り直す。401 が返ったら再接続をやめ `auth-error` にする。
 */
export class HostConnection {
  private status: ConnectionStatus = "disconnected";
  private socket: WebSocket | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private backoffMs = 0;
  private generation = 0;
  private config: ConnectionConfig | undefined;

  constructor(private readonly handlers: HostConnectionHandlers) {}

  /** 現在の接続状態 (窓を作り直したときに送り直すため)。 */
  currentStatus(): ConnectionStatus {
    return this.status;
  }

  /** 設定で接続し直す。古い接続と再接続の予約は捨てる。 */
  start(config: ConnectionConfig): void {
    this.generation += 1;
    this.clearRetry();
    this.closeSocket();
    this.config = config;
    this.backoffMs = 0;
    void this.connect(this.generation);
  }

  /** 接続と再接続を止める。 */
  stop(): void {
    this.generation += 1;
    this.clearRetry();
    this.closeSocket();
    this.config = undefined;
    this.setStatus("disconnected");
  }

  /** ホスト API の呼び出しで 401 が返ったときに呼ぶ。再接続をやめて認証エラーにする。 */
  stopForAuthError(): void {
    this.generation += 1;
    this.clearRetry();
    this.closeSocket();
    this.setStatus("auth-error");
  }

  private setStatus(status: ConnectionStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.handlers.onStatus(status);
  }

  private clearRetry(): void {
    if (this.retryTimer !== undefined) {
      clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    }
  }

  private closeSocket(): void {
    this.socket?.close();
    this.socket = undefined;
  }

  private scheduleRetry(generation: number): void {
    this.backoffMs = nextBackoffMs(this.backoffMs);
    this.setStatus("disconnected");
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if (generation === this.generation) void this.connect(generation);
    }, this.backoffMs);
  }

  private async connect(generation: number): Promise<void> {
    const config = this.config;
    if (!config) return;
    this.setStatus("connecting");

    let ticket: string;
    try {
      const response = await fetch(`${normalizeServerUrl(config.serverUrl)}/api/host/ws-ticket`, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.hostToken}` },
      });
      if (generation !== this.generation) return;
      if (response.status === 401) {
        this.setStatus("auth-error");
        return;
      }
      if (!response.ok) throw new Error(`ws-ticket の取得に失敗しました: HTTP ${response.status}`);
      const parsed = parseWsTicket(await response.json());
      if (!parsed) throw new Error("ws-ticket の応答に ticket が含まれていません");
      ticket = parsed;
    } catch (error) {
      if (generation !== this.generation) return;
      console.error(error);
      this.scheduleRetry(generation);
      return;
    }
    if (generation !== this.generation) return;

    let url: string;
    try {
      url = buildWsUrl(config.serverUrl, ticket);
    } catch (error) {
      console.error(error);
      this.setStatus("disconnected");
      return;
    }

    const socket = new WebSocket(url);
    this.socket = socket;
    socket.addEventListener("open", () => {
      if (generation !== this.generation || this.socket !== socket) return;
      this.backoffMs = 0;
      this.setStatus("connected");
    });
    socket.addEventListener("message", (message) => {
      if (generation !== this.generation || this.socket !== socket) return;
      const event = parseServerEvent(message.data as string);
      if (!event) {
        console.error(`検証に落ちたイベントを捨てました: ${String(message.data)}`);
        return;
      }
      this.handlers.onEvent(event);
    });
    socket.addEventListener("close", () => {
      if (generation !== this.generation || this.socket !== socket) return;
      this.socket = undefined;
      this.scheduleRetry(generation);
    });
    socket.addEventListener("error", (error) => {
      if (generation !== this.generation) return;
      console.error(error);
    });
  }
}

/** コメント削除 (`DELETE /api/host/comments/:id`) を Bearer 付きで呼ぶ。結果の HTTP 状態を返す。 */
export const deleteHostComment = async (config: ConnectionConfig, id: string): Promise<number> => {
  const response = await fetch(
    `${normalizeServerUrl(config.serverUrl)}/api/host/comments/${encodeURIComponent(id)}`,
    { method: "DELETE", headers: { Authorization: `Bearer ${config.hostToken}` } },
  );
  return response.status;
};
