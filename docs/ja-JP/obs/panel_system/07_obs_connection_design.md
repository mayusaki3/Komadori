[目次](../../目次.md) > [OBS 関連ドキュメント インデックス](../目次（OBS%20関連ドキュメント）.md) > [パネルシステム概要](00_パネルシステム概要.md) > [OBS 実連携 第1工程 要件定義](06_obs_connection_requirements.md) > OBS 実連携 第1工程 詳細設計

# OBS 実連携 第1工程 詳細設計

## 1. 目的・適用範囲

[OBS 実連携 第1工程 要件定義](06_obs_connection_requirements.md) に基づく設計。本書の確定範囲はコンポーネント構成、責務分離、接続状態のステートマシンおよび異常種別による再接続方針である。実装済みを意味しない。参照基準は [82d9b47b0b6077e8a3a1f48dd5fc8f401cc2cd60](https://github.com/mayusaki3/Komadori/commit/82d9b47b0b6077e8a3a1f48dd5fc8f401cc2cd60) とする。

## 2. コンポーネント構成（確定）

操作・通信管理分離方式（B 案）を採用する。既存の ObsController インターフェースを維持し、実 OBS の操作と接続管理を別コンポーネントに分離する。

~~~mermaid
flowchart TD
    Dock[Dock UI] <--> Server[Panel Server]
    SD[Stream Deck] <--> Server
    Server <--> Core[Control Core]
    Core <--> Controller[OBS Controller]
    Core <--> Http[HTTP Client]
    Controller <--> Manager[OBS Connection Manager]
    Manager <--> Transport[通信ライブラリ]
    Transport <--> OBS[OBS Studio]
~~~

HTTP の実連携、状態のボタン表示反映、一括操作、Stream Deck SDK 実連携は第1工程の対象外とする。

## 3. 責務分担（確定）

| コンポーネント | 責務 |
|---|---|
| Panel Server | クライアント通信、アクセス制御、クライアント接続管理。Control Core へのメッセージ仲介。 |
| Control Core | panel.json 検証、ページ管理、既存アクション実行、操作結果・エラーのクライアント通知。OBS 通信の直接管理は行わない。 |
| OBS Controller | 既存 ObsController の実装、OBS 操作への変換、配信・録画状態の取得・管理、操作エラーの変換。 |
| OBS Connection Manager | OBS 接続・認証、接続状態管理、再接続、要求応答管理、タイムアウト、通信終了。 |
| 通信ライブラリ | OBS WebSocket 通信処理。具体的なライブラリと境界 API は後続設計で定義する。 |
| main.ts | 実行モード選択、依存コンポーネントの組み立て、起動・終了管理の入口。テスト対象となる判断・処理はテスト可能なコンポーネントに委譲する。 |

## 4. 責務境界と互換性（確定）

- OBS の接続状態と配信・録画状態は別に管理する。切断・取得失敗による状態不明を停止と同一視しない。
- OBS Controller は Connection Manager を介して OBS と通信する。Control Core に通信ライブラリ固有の処理を持ち込まない。
- OBS 未起動・終了時も Panel System は稼働を継続する。未接続の OBS 操作を拒否し、過去の操作を自動再実行しない。
- 実 OBS 接続とダミー動作を明確に分離する。実接続に失敗しても暗黙的なダミーへの切替を行わない。
- 既存 panel.json、ObsController、メッセージ仕様、操作名・別名を維持する。追加 API やエラー通知の具体形式は後続設計で定める。
- 実 OBS 操作を可能にする前に、Panel Server のループバック待受と許可クライアントの制御を保証する。

## 5. ファイル構成案

以下を第1工程の設計上の配置とする。各ファイルの詳細な API と最終構成は後続設計で定義する。

~~~text
OBS/panel_system/src/
├── control-core.ts
├── dock/
│   ├── panel.html
│   └── panel.ts
├── server/
│   ├── main.ts
│   └── server.ts
├── streamdeck/
│   └── core.ts
└── obs/
    ├── controller.ts
    ├── connection-manager.ts
    └── types.ts
~~~

| 新規ファイル | 役割 |
|---|---|
| obs/controller.ts | OBS Controller の実装 |
| obs/connection-manager.ts | OBS 通信とライフサイクル管理 |
| obs/types.ts | 接続状態、OBS 状態、エラー等の共通型 |

## 6. 検証方針（確定）

[テスト方針](../tests/panel_system/00_test_policy.md) および OBS-REQ-018 に従う。

- OBS Controller、OBS Connection Manager のすべての単体カバレッジ指標を 100% とする。
- 通信依存を差し替え、実 OBS なしで正常・異常・再接続経路を検証できる構成を採用する。
- Control Core、Panel Server、Dock UI、Stream Deck Core の既存テストと品質水準を維持する。
- main.ts の起動エントリーポイントとしての扱いは現行方針に従う。
- 単体テストに加え、結合テスト・実 OBS 連携検証を行う。テストケースは詳細設計確定後に定義する。

## 7. 接続状態のステートマシン（確定）

### 7.1 状態管理の分離

| 管理対象 | 管理主体 |
|---|---|
| Panel System 稼働状態 | Panel System |
| OBS 通信接続状態 | OBS Connection Manager |
| OBS 配信・録画状態 | OBS Controller |

OBS 通信接続状態の変化は Panel System の稼働状態を直接変更しない。OBS 非依存機能は継続する。

### 7.2 接続状態

| 状態 | 意味 | OBS 操作受付 |
|---|---|---|
| DISCONNECTED | 未接続・初期状態 | 不可 |
| CONNECTING | 接続・認証処理中 | 不可 |
| CONNECTED | 接続・認証完了 | 可能 |
| RETRY_WAIT | 自動再接続待機中 | 不可 |
| ERROR | 自動復旧対象外の接続異常 | 不可 |
| STOPPING | 通信終了処理中 | 不可 |
| STOPPED | 通信終了完了 | 不可 |

CONNECTED においてもクライアントのアクセス制御は必要である。

### 7.3 状態遷移

~~~mermaid
stateDiagram-v2
    [*] --> DISCONNECTED
    DISCONNECTED --> CONNECTING: 起動指示
    CONNECTING --> CONNECTED: 接続・認証成功
    CONNECTING --> RETRY_WAIT: 一時的失敗
    CONNECTING --> ERROR: 自動復旧対象外
    CONNECTED --> RETRY_WAIT: 通信断・OBS終了
    CONNECTED --> ERROR: 自動復旧対象外
    RETRY_WAIT --> CONNECTING: 再接続時期到達
    ERROR --> CONNECTING: 明示的再試行
    DISCONNECTED --> STOPPING: 終了指示
    CONNECTING --> STOPPING: 終了指示
    CONNECTED --> STOPPING: 終了指示
    RETRY_WAIT --> STOPPING: 終了指示
    ERROR --> STOPPING: 終了指示
    STOPPING --> STOPPED: 通信解放完了
~~~

| 遷移 ID | 現在状態 | イベント | 遷移先 |
|---|---|---|---|
| OBS-ST-001 | DISCONNECTED | 起動指示 | CONNECTING |
| OBS-ST-002 | CONNECTING | 接続・認証成功 | CONNECTED |
| OBS-ST-003 | CONNECTING | OBS 未起動・一時的通信失敗 | RETRY_WAIT |
| OBS-ST-004 | CONNECTING | 認証不正等の自動復旧対象外異常 | ERROR |
| OBS-ST-005 | CONNECTED | 通信断・OBS 終了 | RETRY_WAIT |
| OBS-ST-006 | CONNECTED | 自動復旧対象外異常 | ERROR |
| OBS-ST-007 | RETRY_WAIT | 再接続時期到達 | CONNECTING |
| OBS-ST-008 | ERROR | 明示的再試行指示 | CONNECTING |
| OBS-ST-009 | DISCONNECTED / CONNECTING / CONNECTED / RETRY_WAIT / ERROR | 終了指示 | STOPPING |
| OBS-ST-010 | STOPPING | 通信解放完了 | STOPPED |

終了指示は再接続処理より優先する。終了中・終了完了後に過去の再接続予約や遅延イベントによって再接続しない。以前の接続に属する応答・イベントによって、現在の接続状態や OBS 配信・録画状態を変更しない。具体的なイベント識別方式、停止時の資源解放手順は後続設計で定義する。

### 7.4 異常種別と再接続方針

異常種別による自動・明示的再接続の分離（B 案）を採用する。

| 異常 | 復旧方式 |
|---|---|
| OBS 未起動・一時的通信失敗・通信断 | RETRY_WAIT から自動再接続 |
| 認証不正、設定不正等の自動復旧対象外異常 | ERROR に遷移し異常通知。原因対処後の明示的再試行を待つ。 |

ERROR 中に自動再試行を繰り返さない。明示的再試行のために Panel System 自体を停止・再起動することは必須としない。操作失敗、結果不明となった操作要求は自動再送しない。個別エラーの分類、再試行指示の入口、再試行間隔、タイムアウト値は後続設計で定める。

### 7.5 OBS 配信・録画状態

配信と録画それぞれについて ACTIVE（動作中）、INACTIVE（停止中）、UNKNOWN（状態不明）を独立して保持する。

- 初期状態および通信断・終了時には状態を UNKNOWN とする。
- 接続・認証が完了した時点で状態取得を開始し、再接続後も再取得する。
- 状態取得に失敗した場合、取得できなかった状態を UNKNOWN とし、INACTIVE と扱わない。
- 状態取得の失敗だけを理由として、常に通信切断を行うわけではない。通信断と状態取得失敗を区別する。
- 通信断・終了によって OBS 自体の配信・録画の開始・停止を指示しない。
- 状態取得と操作結果の反映方法・整合性制御は後続の状態取得設計で定義する。

## 8. 後続設計（未確定）

1. 接続先設定・認証情報管理。
2. 再接続・タイムアウト制御。
3. OBS WebSocket API と既存操作の対応付け。
4. エラー処理・状態取得。
5. Panel Server のアクセス制御。
6. 終了処理。

後続設計とテストケースを確定してから実装する。

---

[目次](../../目次.md) > [OBS 関連ドキュメント インデックス](../目次（OBS%20関連ドキュメント）.md) > [パネルシステム概要](00_パネルシステム概要.md) > [OBS 実連携 第1工程 要件定義](06_obs_connection_requirements.md) > OBS 実連携 第1工程 詳細設計
