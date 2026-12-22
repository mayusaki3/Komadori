import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * hoisted: vi.mock より前に初期化される必要がある共有状態
 */
const hoisted = vi.hoisted(() => {
  return {
    initializeSpy: vi.fn(),
    handleMessageSpy: vi.fn(),

    // ws server instances
    wssInstances: [] as any[],

    // 最後に new ControlCore(opts) された opts を拾えるようにする（必要なら）
    lastCoreOptions: undefined as any,
  };
});

/**
 * ws の WebSocketServer を差し替え
 */
vi.mock("ws", () => {
  class FakeWebSocketServer {
    static instances: FakeWebSocketServer[] = [];

    public port: number;
    private handlers: Record<string, Function | undefined> = {};

    constructor(opts: { port: number }) {
      this.port = opts.port;
      FakeWebSocketServer.instances.push(this);
      hoisted.wssInstances.push(this);
    }

    on(event: "connection", cb: (ws: any) => void) {
      this.handlers[event] = cb;
    }

    emitConnection(ws: any) {
      const cb = this.handlers["connection"];
      if (cb) cb(ws);
    }
  }

  // main/server.ts 側は named import しているので named export で返す
  return {
    WebSocketServer: FakeWebSocketServer,
  };
});

/**
 * ControlCoreをモックに置き換え、初期化とメッセージ転送を検証する。
 */
vi.mock("../src/control-core.js", () => {
  class ControlCore {
    /** @param opts ControlCoreの構成情報 */
    constructor(opts: any) {
      hoisted.lastCoreOptions = opts;
    }

    /** 初期化処理の呼び出しを記録する。 */
    initialize() {
      hoisted.initializeSpy();
    }

    /**
     * サーバーから転送されたメッセージを記録する。
     * @param msg サーバーが解析した受信メッセージ
     */
    async handleMessage(msg: any) {
      hoisted.handleMessageSpy(msg);
    }
  }

  return { ControlCore };
});

class FakeWsClient {
  public OPEN = 1;
  public readyState = 1;

  public send = vi.fn();

  private handlers: Record<string, Function | undefined> = {};

  on(event: "close" | "message", cb: Function) {
    this.handlers[event] = cb;
  }

  emitClose() {
    const cb = this.handlers["close"];
    if (cb) cb();
  }

  async emitMessage(data: any) {
    const cb = this.handlers["message"];
    if (cb) {
      // server.ts 側は (data: RawData) で受けて String(data) する想定
      await cb(data);
    }
  }
}

describe("Server bootstrap (tests/server.spec.ts)", () => {
  const originalLog = console.log;

  beforeEach(async () => {
    // spy リセット
    hoisted.initializeSpy.mockClear();
    hoisted.handleMessageSpy.mockClear();
    hoisted.lastCoreOptions = undefined;

    // ws instances リセット（FakeWebSocketServer.instances は vi.mock 側の static なので、import 後に参照する）
    hoisted.wssInstances.length = 0;

    // main.ts が import 時に起動するので、毎回 module cache を切る
    vi.resetModules();

    // noisy log を抑制（必要なら）
    console.log = vi.fn() as any;
  });

  afterEach(() => {
    console.log = originalLog;
    vi.restoreAllMocks();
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
});
