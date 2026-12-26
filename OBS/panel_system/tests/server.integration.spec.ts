/* @vitest-environment node */
/**
 * 実 WebSocket 接続を利用したサーバー停止処理の結合テスト。
 * OBS、HTTP および ControlCore の処理は対象外とする。
 */
import { once } from "node:events";
import { describe, it, expect, vi, afterEach } from "vitest";
import { WebSocket, type WebSocketServer } from "ws";
import { createPanelServer, type PanelServerHandle } from "../src/server/server";

const tracked = vi.hoisted(() => ({
  servers: [] as WebSocketServer[],
}));

// 実サーバーの通信動作を維持し、待受先と動的ポートをテスト側で取得する。
vi.mock("ws", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ws")>();
  class LocalWebSocketServer extends actual.WebSocketServer {
    constructor(options: import("ws").ServerOptions) {
      super({ ...options, host: "127.0.0.1" });
      tracked.servers.push(this);
    }
  }
  return { ...actual, WebSocketServer: LocalWebSocketServer };
});

// 停止処理に関係しないコアの処理と設定ファイル読み込みを分離する。
vi.mock("../src/control-core.js", () => ({
  ControlCore: class {
    initialize() {}
    pushPageUpdate() {}
  },
}));

const STOP_TIMEOUT_MS = 2_000;

/**
 * 処理が指定時間内に終了することを保証する。
 * @param operation 完了を待つ処理
 * @param label 失敗時の識別名
 */
async function within<T>(operation: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(
          `${label}: ${STOP_TIMEOUT_MS}ms 以内に完了しなかった`,
        )), STOP_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

describe("Panel Server / 実 WebSocket 停止処理", () => {
  let handle: PanelServerHandle | undefined;
  let wss: WebSocketServer | undefined;
  let stopPromise: Promise<void> | undefined;
  const clients: WebSocket[] = [];

  /** 空きポートでサーバーを生成し、待受開始を確認する。 */
  async function startServer(): Promise<number> {
    handle = createPanelServer({ port: 0, obs: {}, http: {} });
    wss = tracked.servers[tracked.servers.length - 1];
    if (!wss.address()) await within(once(wss, "listening"), "待受開始");
    const address = wss.address();
    if (!address || typeof address === "string") {
      throw new Error("TCP 待受ポートを取得できなかった");
    }
    return address.port;
  }

  /**
   * ループバックへ実クライアントを接続する。
   * @param port OS が割り当てた待受ポート
   * @returns 接続済み WebSocket
   */
  async function connect(port: number): Promise<WebSocket> {
    const accepted = once(wss!, "connection");
    const client = new WebSocket(`ws://127.0.0.1:${port}`);
    clients.push(client);
    await within(Promise.all([once(client, "open"), accepted]), "WS 接続");
    return client;
  }

  /** 停止処理を一度だけ開始し、後処理でも同じ Promise を使用する。 */
  function stop(): Promise<void> {
    return stopPromise ??= handle!.stop();
  }

  afterEach(async () => {
    // 停止処理がタイムアウトしても、実ソケットを残さず後続テストに影響させない。
    try {
      for (const client of clients) {
        if (client.readyState !== WebSocket.CLOSED) client.terminate();
      }
      if (wss) {
        for (const peer of wss.clients) peer.terminate();
      }
      if (handle) await within(stop(), "後処理");
    } finally {
      clients.length = 0;
      tracked.servers.length = 0;
      handle = undefined;
      wss = undefined;
      stopPromise = undefined;
    }
  });

  it("SV-IT-001: 接続なしで停止できる", async () => {
    await startServer();
    expect(wss!.clients.size).toBe(0);
    await within(stop(), "停止");
    expect(wss!.address()).toBeNull();
  });

  it("SV-IT-002: 1 クライアント接続中に停止できる", async () => {
    const port = await startServer();
    const client = await connect(port);
    expect(wss!.clients.size).toBe(1);
    const closed = once(client, "close");
    await within(Promise.all([stop(), closed]), "接続中の停止");
    expect(client.readyState).toBe(WebSocket.CLOSED);
    expect(wss!.clients.size).toBe(0);
    expect(wss!.address()).toBeNull();
  });

  it("SV-IT-003: 複数クライアント接続中に停止できる", async () => {
    const port = await startServer();
    const first = await connect(port);
    const second = await connect(port);
    expect(wss!.clients.size).toBe(2);
    const closed = [once(first, "close"), once(second, "close")];
    await within(Promise.all([stop(), ...closed]), "複数接続中の停止");
    expect(first.readyState).toBe(WebSocket.CLOSED);
    expect(second.readyState).toBe(WebSocket.CLOSED);
    expect(wss!.clients.size).toBe(0);
    expect(wss!.address()).toBeNull();
  });

  it("SV-IT-004: クライアントが先に切断した場合は停止できる", async () => {
    const port = await startServer();
    const client = await connect(port);
    const peer = [...wss!.clients][0];
    const closed = Promise.all([once(client, "close"), once(peer, "close")]);
    client.close();
    await within(closed, "クライアント切断");
    expect(wss!.clients.size).toBe(0);
    await within(stop(), "停止");
    expect(wss!.address()).toBeNull();
  });
});
