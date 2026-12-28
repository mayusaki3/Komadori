/** WebSocket と ControlCore を分離した Server 単体テスト。 */
import { EventEmitter } from "node:events";
import { fileURLToPath } from "node:url";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ControlCoreOptions } from "../src/control-core";
import type { PanelServerHandle, PanelServerOptions } from "../src/server/server";

/** vi.mock のファクトリとテストが共有する状態。 */
const hoisted = vi.hoisted(() => {
  const wssInstances: FakeWebSocketServer[] = [];

  /** 実際のポートを使用せず、停止通知の順序を制御する。 */
  class FakeWebSocketServer {
    readonly port: number;
    private connectionHandler?: (ws: FakeWsClient) => void;
    private closeCallback?: () => void;

    constructor(opts: { port: number }) {
      this.port = opts.port;
      wssInstances.push(this);
    }

    on(event: "connection", callback: (ws: FakeWsClient) => void) {
      this.connectionHandler = callback;
    }

    /** 接続を通知する。 */
    emitConnection(ws: FakeWsClient) {
      if (!this.connectionHandler) throw new Error("connection handler missing");
      this.connectionHandler(ws);
    }

    /** 停止要求を記録する。完了通知はテスト側が発火する。 */
    close = vi.fn((callback: () => void) => {
      this.closeCallback = callback;
    });

    /** サーバーの停止完了を通知する。 */
    finishClose() {
      const callback = this.closeCallback;
      this.closeCallback = undefined;
      callback?.();
    }
  }

  return {
    FakeWebSocketServer,
    wssInstances,
    states: { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 },
    initializeSpy: vi.fn(),
    pushPageUpdateSpy: vi.fn(),
    handleMessageSpy: vi.fn<(msg: unknown) => Promise<void>>(),
    lastCoreOptions: undefined as ControlCoreOptions | undefined,
    lastCoreInstance: undefined as object | undefined,
    omitPushPageUpdate: false,
    omitHandleMessage: false,
  };
});

vi.mock("ws", () => ({
  WebSocketServer: hoisted.FakeWebSocketServer,
  WebSocket: hoisted.states,
}));

/** コアの実処理を実行せず、構成・初期化・転送を観測する。 */
vi.mock("../src/control-core.js", () => {
  class ControlCore {
    readonly pushPageUpdate?: () => void;
    readonly handleMessage?: (msg: unknown) => Promise<void>;

    constructor(opts: ControlCoreOptions) {
      hoisted.lastCoreOptions = opts;
      hoisted.lastCoreInstance = this;
      if (!hoisted.omitPushPageUpdate) {
        this.pushPageUpdate = () => hoisted.pushPageUpdateSpy();
      }
      if (!hoisted.omitHandleMessage) {
        this.handleMessage = async (msg) => {
          await hoisted.handleMessageSpy(msg);
        };
      }
    }

    initialize() {
      hoisted.initializeSpy();
    }
  }
  return { ControlCore };
});

/** クライアントの状態と close / message イベントを制御する。 */
class FakeWsClient extends EventEmitter {
  public readyState: number = hoisted.states.OPEN;
  public send = vi.fn<(data: string) => void>();
  public close = vi.fn(() => {
    this.readyState = hoisted.states.CLOSING;
  });

  constructor() {
    super();
    clients.push(this);
  }

  /** close イベントを通知し、once リスナーも実際に発火させる。 */
  emitClose() {
    this.readyState = hoisted.states.CLOSED;
    this.emit("close");
  }

  /** 非同期の受信処理が終了するまで待機する。 */
  async emitMessage(data: string) {
    for (const listener of this.listeners("message")) {
      await listener(data);
    }
  }
}

const clients: FakeWsClient[] = [];
const pendingStops: Promise<void>[] = [];

/**
 * 実通信なしでサーバーを生成し、コアに渡された構成を取得する。
 * @param options サーバー設定。省略時は既定値を検証する。
 */
async function createServer(options?: PanelServerOptions) {
  const { createPanelServer } = await import("../src/server/server");
  const handle = options === undefined ? createPanelServer() : createPanelServer(options);
  const wss = hoisted.wssInstances[hoisted.wssInstances.length - 1];
  const coreOptions = hoisted.lastCoreOptions;
  if (!wss || !coreOptions) throw new Error("server or core options missing");
  const broadcaster = coreOptions.broadcaster;
  if (typeof broadcaster !== "function") throw new Error("function broadcaster required");
  return { handle, wss, coreOptions, broadcast: broadcaster };
}

/**
 * 停止 Promise の完了・失敗・未完了を観測可能にする。
 * @param handle 停止対象のサーバー
 */
function beginStop(handle: PanelServerHandle) {
  let status: "pending" | "fulfilled" | "rejected" = "pending";
  const promise = handle.stop();
  pendingStops.push(promise);
  void promise.then(
    () => { status = "fulfilled"; },
    () => { status = "rejected"; },
  );
  return { promise, status: () => status };
}

/** 固定時間の待機ではなく、保留中のマイクロタスクを処理させる。 */
async function flushEvents() {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

describe("Server bootstrap (tests/server.spec.ts)", () => {
  beforeEach(() => {
    hoisted.initializeSpy.mockReset();
    hoisted.pushPageUpdateSpy.mockReset();
    hoisted.handleMessageSpy.mockReset().mockResolvedValue(undefined);
    hoisted.lastCoreOptions = undefined;
    hoisted.lastCoreInstance = undefined;
    hoisted.omitPushPageUpdate = false;
    hoisted.omitHandleMessage = false;
    hoisted.wssInstances.length = 0;
    clients.length = 0;
    pendingStops.length = 0;
    // main.ts は import 時に起動するので、各テストでキャッシュを切る。
    vi.resetModules();
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(async () => {
    try {
      // 途中でアサーションが失敗しても、制御中の停止イベントを解放する。
      for (const wss of hoisted.wssInstances) wss.finishClose();
      await flushEvents();
      for (const client of clients) client.emitClose();
      await Promise.allSettled(pendingStops);
    } finally {
      for (const client of clients) client.removeAllListeners();
      clients.length = 0;
      pendingStops.length = 0;
      hoisted.wssInstances.length = 0;
      vi.restoreAllMocks();
    }
  });

  it("SV-001: PORT=7345 で WebSocketServer を生成し、ControlCore.initialize を呼ぶ", async () => {
    await import("../src/server/main");

    // WebSocketServer が 1 回生成されていること
    expect(hoisted.wssInstances.length).toBe(1);
    expect(hoisted.wssInstances[0].port).toBe(7345);

    // ControlCore.initialize が呼ばれていること
    expect(hoisted.initializeSpy).toHaveBeenCalledTimes(1);
  });

  /**
   * 正常なJSONをメッセージ種別に関係なくControlCoreへ転送することを検証する。
   */
  it("SV-002: 正常なJSONメッセージをControlCoreへ転送する", async () => {
    await import("../src/server/main");

    const wss = hoisted.wssInstances[0];
    const ws = new FakeWsClient();

    // WebSocketクライアントを接続する。
    wss.emitConnection(ws);

    // ボタンクリックメッセージの転送を検証する。
    const buttonClickMessage = {
      type: "button.click",
      payload: { page: "main", x: 1, y: 2 },
    };
    await ws.emitMessage(JSON.stringify(buttonClickMessage));
    expect(hoisted.handleMessageSpy).toHaveBeenCalledTimes(1);
    expect(hoisted.handleMessageSpy).toHaveBeenNthCalledWith(1, buttonClickMessage);

    // ページ切り替えメッセージの転送を検証する。
    const pageSwitchMessage = {
      type: "page.switch",
      payload: { page: "util" },
    };
    await ws.emitMessage(JSON.stringify(pageSwitchMessage));
    expect(hoisted.handleMessageSpy).toHaveBeenCalledTimes(2);
    expect(hoisted.handleMessageSpy).toHaveBeenNthCalledWith(2, pageSwitchMessage);
  });

  it("SV-003: 不正 JSON は warn して落ちない", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    await import("../src/server/main");

    const wss = hoisted.wssInstances[0];
    const ws = new FakeWsClient();

    wss.emitConnection(ws);

    await ws.emitMessage("{broken json");

    expect(warnSpy).toHaveBeenCalled();
    expect(hoisted.handleMessageSpy).toHaveBeenCalledTimes(0);
  });
  it("SV-004: 既定ポート・設定パス・起動ログを使用する", async () => {
    const { handle, wss, coreOptions } = await createServer();

    expect(handle.port).toBe(7345);
    expect(wss.port).toBe(7345);
    expect(coreOptions.configPath).toBe(fileURLToPath(new URL("../config/panel.json", import.meta.url)));
    expect(handle.core).toBe(hoisted.lastCoreInstance);
    expect(hoisted.initializeSpy).toHaveBeenCalledTimes(1);

    handle.start();
    expect(console.log).toHaveBeenCalledWith(
      "[panel_system] WebSocket server listening on ws://127.0.0.1:7345",
    );
    expect(hoisted.wssInstances).toHaveLength(1);
    expect(hoisted.initializeSpy).toHaveBeenCalledTimes(1);
  });

  it("SV-005: 指定オプションを保持し、ポート0を既定値へ置換しない", async () => {
    const obs = { setScene: vi.fn() };
    const http = { get: vi.fn() };
    const configPath = "custom/panel.json";

    for (const port of [9123, 0]) {
      const { handle, wss, coreOptions } = await createServer({ port, configPath, obs, http });
      expect(handle.port).toBe(port);
      expect(wss.port).toBe(port);
      expect(coreOptions.configPath).toBe(configPath);
      expect(coreOptions.obs).toBe(obs);
      expect(coreOptions.http).toBe(http);
      expect(handle.core).toBe(hoisted.lastCoreInstance);
    }
    expect(hoisted.initializeSpy).toHaveBeenCalledTimes(2);
  });

  it("SV-006: 接続ごとにページ更新を要求し、新規クライアントにも送信する", async () => {
    const { wss, broadcast } = await createServer();
    const update = { type: "page.update", payload: { currentPage: "main", buttons: [] } };
    hoisted.pushPageUpdateSpy.mockImplementation(() => broadcast(update));
    const first = new FakeWsClient();
    const second = new FakeWsClient();

    wss.emitConnection(first);
    expect(hoisted.initializeSpy).toHaveBeenCalledTimes(1);
    expect(hoisted.pushPageUpdateSpy).toHaveBeenCalledTimes(1);
    expect(first.send).toHaveBeenCalledTimes(1);
    expect(first.send).toHaveBeenCalledWith(JSON.stringify(update));
    expect(second.send).not.toHaveBeenCalled();

    wss.emitConnection(second);
    expect(hoisted.pushPageUpdateSpy).toHaveBeenCalledTimes(2);
    expect(first.send).toHaveBeenCalledTimes(2);
    expect(second.send).toHaveBeenCalledTimes(1);
    expect(second.send).toHaveBeenCalledWith(JSON.stringify(update));

    // optional call の互換経路でも接続とクライアント管理を維持する。
    hoisted.omitPushPageUpdate = true;
    const fallback = await createServer();
    const third = new FakeWsClient();
    fallback.wss.emitConnection(third);
    expect(hoisted.pushPageUpdateSpy).toHaveBeenCalledTimes(2);
    fallback.broadcast(update);
    expect(third.send).toHaveBeenCalledTimes(1);
    expect(third.send).toHaveBeenCalledWith(JSON.stringify(update));
  });

  it("SV-007: 複数のOPENクライアントへ同じJSONを送信する", async () => {
    const { wss, broadcast } = await createServer();
    const first = new FakeWsClient();
    const second = new FakeWsClient();
    wss.emitConnection(first);
    wss.emitConnection(second);

    const update = {
      type: "page.update",
      payload: { currentPage: "main", buttons: [{ x: 1, y: 2, label: "配信" }] },
    };
    broadcast(update);

    for (const client of [first, second]) {
      expect(client.send).toHaveBeenCalledTimes(1);
      expect(client.send).toHaveBeenCalledWith(JSON.stringify(update));
      expect(JSON.parse(client.send.mock.calls[0][0])).toEqual(update);
    }
  });

  it("SV-008: 非OPENへの送信を抑止し、切断通知後は管理対象から除外する", async () => {
    const { wss, broadcast } = await createServer();
    const update = { type: "page.update", payload: { currentPage: "main", buttons: [] } };

    expect(() => broadcast(update)).not.toThrow();

    const connected = new FakeWsClient();
    const removed = new FakeWsClient();
    const others = [hoisted.states.CONNECTING, hoisted.states.CLOSING, hoisted.states.CLOSED]
      .map((state) => {
        const client = new FakeWsClient();
        client.readyState = state;
        return client;
      });
    for (const client of [connected, removed, ...others]) wss.emitConnection(client);
    broadcast(update);
    expect(connected.send).toHaveBeenCalledTimes(1);
    expect(removed.send).toHaveBeenCalledTimes(1);
    for (const client of others) expect(client.send).not.toHaveBeenCalled();

    removed.emitClose();
    // 状態フィルタだけでなく管理集合からの削除を判定するためのモック上の観測。
    removed.readyState = hoisted.states.OPEN;
    broadcast(update);
    expect(connected.send).toHaveBeenCalledTimes(2);
    expect(removed.send).toHaveBeenCalledTimes(1);
    for (const client of others) expect(client.send).not.toHaveBeenCalled();
  });

  it("SV-009: 既定OBSダミーの操作と状態取得を実行する", async () => {
    const { coreOptions: { obs } } = await createServer();
    expect(await obs.setScene?.("Scene A")).toBeUndefined();
    expect(await obs.toggleStream?.()).toBeUndefined();
    expect(await obs.toggleRecord?.()).toBeUndefined();
    expect(await obs.toggleMute?.("Mic")).toBeUndefined();
    expect(await obs.setSourceVisibility?.("Scene A", "Camera", false)).toBeUndefined();
    expect(await obs.getStatus?.()).toEqual({ streaming: false, recording: false });
    expect(vi.mocked(console.log).mock.calls).toEqual([
      ["[OBS] setScene:", "Scene A"],
      ["[OBS] toggleStream"],
      ["[OBS] toggleRecord"],
      ["[OBS] toggleMute:", "Mic"],
      ["[OBS] setSourceVisibility:", "Scene A", "Camera", false],
    ]);
  });

  it("SV-010: 既定HTTPダミーがGET・POSTの引数を記録し空オブジェクトを返す", async () => {
    const { coreOptions: { http } } = await createServer();
    const url = "https://example.test/panel";
    const body = { enabled: true };
    expect(await http.get?.(url)).toEqual({});
    expect(await http.post?.(url, body)).toEqual({});
    expect(vi.mocked(console.log).mock.calls).toEqual([
      ["[HTTP] GET:", url],
      ["[HTTP] POST:", url, body],
    ]);
  });

  it("SV-011: 接続なしでもサーバー停止通知を待機する", async () => {
    const { handle, wss } = await createServer();
    const stop = beginStop(handle);

    expect(wss.close).toHaveBeenCalledTimes(1);
    await flushEvents();
    expect(stop.status()).toBe("pending");

    wss.finishClose();
    await expect(stop.promise).resolves.toBeUndefined();
    expect(stop.status()).toBe("fulfilled");
  });

  it("SV-012: 全クライアントとサーバーの停止通知を順序に依存せず待機する", async () => {
    for (const serverFirst of [true, false]) {
      const { handle, wss, broadcast } = await createServer();
      const first = new FakeWsClient();
      const second = new FakeWsClient();
      wss.emitConnection(first);
      wss.emitConnection(second);
      const stop = beginStop(handle);

      expect(wss.close).toHaveBeenCalledTimes(1);
      expect(first.close).toHaveBeenCalledTimes(1);
      expect(second.close).toHaveBeenCalledTimes(1);
      const stopOrder = wss.close.mock.invocationCallOrder[0];
      expect(stopOrder).toBeLessThan(first.close.mock.invocationCallOrder[0]);
      expect(stopOrder).toBeLessThan(second.close.mock.invocationCallOrder[0]);

      await flushEvents();
      expect(stop.status()).toBe("pending");

      const notifications = serverFirst
        ? [() => wss.finishClose(), () => first.emitClose(), () => second.emitClose()]
        : [() => second.emitClose(), () => first.emitClose(), () => wss.finishClose()];

      notifications[0]();
      await flushEvents();
      expect(stop.status()).toBe("pending");
      notifications[1]();
      await flushEvents();
      expect(stop.status()).toBe("pending");
      notifications[2]();

      await expect(stop.promise).resolves.toBeUndefined();
      expect(stop.status()).toBe("fulfilled");

      // 停止後の管理集合が空であることを状態フィルタと分けて確認する。
      first.readyState = second.readyState = hoisted.states.OPEN;
      broadcast({ type: "page.update" });
      expect(first.send).not.toHaveBeenCalled();
      expect(second.send).not.toHaveBeenCalled();
    }
  });

  it("SV-013: CLOSEDクライアントを再切断せず、通知を追加で待たない", async () => {
    const { handle, wss, broadcast } = await createServer();
    const closed = new FakeWsClient();
    const active = new FakeWsClient();
    wss.emitConnection(closed);
    wss.emitConnection(active);
    // close イベント通知前に CLOSED 状態へ移行したケース。
    closed.readyState = hoisted.states.CLOSED;
    const stop = beginStop(handle);

    expect(closed.close).not.toHaveBeenCalled();
    expect(active.close).toHaveBeenCalledTimes(1);
    wss.finishClose();
    await flushEvents();
    expect(stop.status()).toBe("pending");
    active.emitClose();

    // CLOSED のクライアントには close イベントを発生させない。
    await expect(stop.promise).resolves.toBeUndefined();
    expect(stop.status()).toBe("fulfilled");
    closed.readyState = hoisted.states.OPEN;
    broadcast({ type: "page.update" });
    expect(closed.send).not.toHaveBeenCalled();
  });

  it("SV-014: 切断要求の同期例外が他クライアントの停止を妨げない", async () => {
    const { handle, wss } = await createServer();
    const failing = new FakeWsClient();
    const normal = new FakeWsClient();
    failing.close.mockImplementationOnce(() => { throw new Error("close failed"); });
    wss.emitConnection(failing);
    wss.emitConnection(normal);
    const stop = beginStop(handle);

    expect(wss.close).toHaveBeenCalledTimes(1);
    expect(failing.close).toHaveBeenCalledTimes(1);
    expect(normal.close).toHaveBeenCalledTimes(1);
    wss.finishClose();
    normal.emitClose();
    await flushEvents();
    expect(stop.status()).toBe("pending");

    // 同期例外があっても close 通知は必要という現行仕様を検証する。
    failing.emitClose();
    await expect(stop.promise).resolves.toBeUndefined();
    expect(stop.status()).toBe("fulfilled");
  });

  it("SV-015: コアの受信処理失敗を警告し、後続メッセージは処理する", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { wss } = await createServer();
    const client = new FakeWsClient();
    wss.emitConnection(client);

    const error = new Error("handleMessage failed");
    const first = { type: "page.switch", payload: { page: "main" } };
    const second = { type: "page.switch", payload: { page: "util" } };
    hoisted.handleMessageSpy.mockRejectedValueOnce(error);

    await expect(client.emitMessage(JSON.stringify(first))).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith("Invalid message:", error);
    expect(hoisted.handleMessageSpy).toHaveBeenNthCalledWith(1, first);

    await expect(client.emitMessage(JSON.stringify(second))).resolves.toBeUndefined();
    expect(hoisted.handleMessageSpy).toHaveBeenNthCalledWith(2, second);
    expect(hoisted.handleMessageSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalledTimes(1);

    // optional call の互換経路では転送せず正常に終了する。
    hoisted.omitHandleMessage = true;
    const fallback = await createServer();
    const other = new FakeWsClient();
    fallback.wss.emitConnection(other);
    await expect(other.emitMessage(JSON.stringify(second))).resolves.toBeUndefined();
    expect(hoisted.handleMessageSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});
