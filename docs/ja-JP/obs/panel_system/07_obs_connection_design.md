[目次](../../目次.md) > [OBS 関連ドキュメント インデックス](../目次（OBS%20関連ドキュメント）.md) > [パネルシステム概要](00_パネルシステム概要.md) > [OBS 実連携 第1工程 要件定義](06_obs_connection_requirements.md) > OBS 実連携 第1工程 詳細設計

# OBS 実連携 第1工程 詳細設計

## 1. 目的・適用範囲

[OBS 実連携 第1工程 要件定義](06_obs_connection_requirements.md) に基づく設計。本書の確定範囲はコンポーネント構成、責務分離、接続状態のステートマシン、異常種別による再接続方針、接続先設定・認証情報管理方式、再接続・タイムアウト制御、OBS WebSocket API との対応付け、複数アクション実行時のエラー処理および OBS 状態取得・整合性管理である。実装済みを意味しない。参照基準は [82d9b47b0b6077e8a3a1f48dd5fc8f401cc2cd60](https://github.com/mayusaki3/Komadori/commit/82d9b47b0b6077e8a3a1f48dd5fc8f401cc2cd60) とする。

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

ERROR 中に自動再試行を繰り返さない。明示的再試行のために Panel System 自体を停止・再起動することは必須としない。操作失敗、結果不明となった操作要求は自動再送しない。再試行間隔とタイムアウト値は第9節に従う。個別エラーの分類、再試行指示の入口は後続設計で定める。

### 7.5 OBS 配信・録画状態

配信と録画それぞれについて ACTIVE（動作中）、INACTIVE（停止中）、UNKNOWN（状態不明）を独立して保持する。

- 初期状態および通信断・終了時には状態を UNKNOWN とする。
- 接続・認証が完了した時点で状態取得を開始し、再接続後も再取得する。
- 状態取得に失敗した場合、取得できなかった状態を UNKNOWN とし、INACTIVE と扱わない。
- 状態取得の失敗だけを理由として、常に通信切断を行うわけではない。通信断と状態取得失敗を区別する。
- 通信断・終了によって OBS 自体の配信・録画の開始・停止を指示しない。
- 状態取得と操作結果の反映方法・整合性制御は第12節に従う。

## 8. 接続先設定・認証情報管理（方式確定）

OBS-REQ-002、003、005、015、017、019 に対応する。ローカル認証ファイル方式と差し替え可能な認証情報取得インターフェースを組み合わせる B 案を採用する。

### 8.1 設定情報の分離

| 分類 | 内容 | 管理方針 |
|---|---|---|
| パネル定義 | ページ、ボタン、アクション | 既存 panel.json を維持する。 |
| 実行環境設定 | OBS 接続先、実接続／ダミーの区別、再接続間隔、タイムアウト、認証ファイルの参照先 | パネル定義と分離する。秘密情報を含まない設定は Git 管理可能とする。 |
| OBS 認証情報 | OBS の認証パスワード | ローカルの認証専用ファイルに保存し、Git 管理対象外とする。 |

設定の配置・形式の例を以下に示す。ファイル名、キー名、既定値、設定優先順位、認証不要時の表現は後続の仕様具体化で確定する。

~~~text
OBS/panel_system/config/
├── panel.json                      # 既存
├── server.json                     # 実行環境設定の候補
└── obs.credentials.local.json      # ローカル認証ファイルの候補（Git 管理対象外）
~~~

実行環境設定例（値は例示）：

~~~json
{
  "version": 1,
  "obs": {
    "mode": "real",
    "url": "ws://127.0.0.1:4455",
    "credentialsFile": "obs.credentials.local.json"
  }
}
~~~

認証ファイルの例（実パスワードを記載しない）：

~~~json
{
  "password": "<OBS認証パスワード>"
}
~~~

### 8.2 認証情報取得の責務分離

- OBS Connection Manager は認証情報取得インターフェースを介して、認証処理に必要な情報を取得する。ローカルファイルの読込・解析方法には直接依存しない。
- 第1工程の取得実装はローカル認証ファイル方式とする。環境変数方式・OS 資格情報ストア方式は拡張候補とし、今回の実装対象には含めない。
- 認証情報の取得はモックに置換可能とし、実際の秘密情報を使用せず単体テストできる構成とする。取得処理と設定検証の新規ロジックも全カバレッジ指標 100% を必須とする。
- 取得した秘密情報は認証に必要な範囲でのみ利用する。URL、ログ、例外通知、クライアントへのメッセージ、テストデータ、Git 管理下の設定例に実パスワードを含めない。

### 8.3 認証異常からの復旧

OBS-ST-004、OBS-ST-008 に対応する。認証不正・必要な認証情報の取得失敗等を自動復旧対象外とし、ERROR 状態で明示的な再試行を待つ。OBS 非依存機能は継続する。

1. 認証異常を検出し、ERROR に遷移する。
2. 利用者が認証ファイルの内容や参照設定を修正する。
3. 明示的な再接続指示で CONNECTING に遷移する。
4. 修正後の接続設定・認証情報を取得し直す。古い認証情報のまま再試行しない。
5. 認証・接続が成功した場合は CONNECTED に遷移し、状態を再取得する。失敗時は異常種別に応じた既定の状態遷移に従う。

Panel System の再起動を復旧の必須条件としない。ファイル変更のみで自動再接続を開始する仕組みは今回の確定範囲に含めない。明示的な再試行の操作入口は後続設計で定める。

### 8.4 保存・運用上の制約

- ローカル認証ファイルが平文の場合、保存先のアクセス権を実行ユーザー等の必要な主体に限定する。認証ファイルの保存・配布手順で明示する。
- 認証ファイルを作成する前に Git 除外設定を追加し、追跡対象外であることを検証する。認証ファイルやその秘密情報を含む複製・バックアップも Git に登録しない。
- 現行 .gitignore に認証ファイル専用の除外設定がないため、実装工程で対応する。本設計の確定に伴う実ファイルの作成や Git 除外設定の変更は行わない。
- 実接続に必要な設定・認証情報が不正な場合、暗黙的なダミー動作へ切り替えない。

## 9. 再接続・タイムアウト制御（確定）

OBS-REQ-005、012、013、014、015 および OBS-ST-003〜010 に対応する。

### 9.1 自動再接続方式

段階的な待機間隔の延長、最大待機間隔あり、一時的異常の再試行回数無制限の B 案を採用する。認証不正等の自動復旧対象外異常には適用しない。

| パラメーター | 初期値 |
|---|---:|
| 初回再接続待機時間 | 2 秒 |
| 待機時間の倍率 | 2 |
| 最大再接続待機時間 | 30 秒 |
| 一時的異常の再試行回数 | 無制限 |
| 接続・認証完了までのタイムアウト | 10 秒 |
| OBS 操作応答タイムアウト | 5 秒 |
| 明示的な認証不正後の自動再試行回数 | 0 回 |

時間パラメーターは実行環境設定から変更可能とする。具体的なキー名と妥当性検証は設定スキーマ設計で規定する。これらは本システムの初期値であり、OBS の既定値を意味しない。

初回接続は待機せずに開始する。連続する一時的失敗後の各待機時間は、初期値の場合、2、4、8、16、30、30、… 秒とする。待機時間は前の接続試行の失敗確定後から次の接続試行開始までの時間であり、接続試行そのものの時間を含まない。接続・認証成功時に待機時間を初回値へ戻す。

### 9.2 タイムアウト時の処理

| 対象 | 処理 |
|---|---|
| 接続・認証完了待ち | 接続試行を終了し、異常原因に従い RETRY_WAIT または ERROR へ遷移する。応答がないことだけでパスワード不正とは断定しない。 |
| OBS 操作応答待ち | タイムアウトを通知する。送信済み操作の結果が確認できない場合は結果不明として扱い、自動再送しない。 |
| OBS 状態取得 | 取得できなかった状態を UNKNOWN とする。状態取得失敗だけを理由に必ず通信を切断するものではない。 |
| 終了処理 | 終了処理設計で別途規定する。 |

送信済み操作の結果が不明の場合は、接続が利用可能になった時点で影響する状態を取得し直す。状態取得によって当該操作の成否が必ず確定するとは限らない。状態取得のために操作要求を再送してはならない。操作結果・状態の具体的な扱いは後続設計で定める。

### 9.3 多重処理の抑止

- 同時に複数の接続試行を実行しない。再接続タイマーを重複して登録しない。
- 前回の接続・認証処理に属する応答、イベント、タイマーによって現在の接続状態を変更しない。
- 終了指示を受けた場合は再接続タイマーを取り消し、新しい接続試行を抑止する。接続中の終了と資源解放の扱いは終了処理設計に従う。
- 再接続は通信の復旧に限定し、未接続中の操作、失敗した操作、結果不明となった操作を自動再実行しない。
- タイマー・通信処理はテスト時に差し替え可能とし、実時間の待機や実 OBS を必要とせず状態遷移および時間境界を検証できる構成とする。

## 10. OBS WebSocket API と既存操作の対応付け（確定）

OBS-REQ-006〜013、017 に対応する。

### 10.1 プロトコル対応方針

OBS WebSocket v5.0.0 から利用できる要求とパラメーターを原則として使用する。OBS Controller が既存アクションを OBS WebSocket の要求へ変換し、Connection Manager が接続確認、送信、応答管理を担当する。既存の panel.json と ObsController の操作名・別名を維持する。

| 操作 ID | Komadori アクション／I/F | OBS WebSocket 要求 | 主要要求パラメーター |
|---|---|---|---|
| OBS-OP-001 | obs.setScene | SetCurrentProgramScene | sceneName = scene |
| OBS-OP-002 | obs.toggleStream / obs.toggleStreaming | ToggleStream | なし |
| OBS-OP-003 | obs.toggleRecord / obs.toggleRecording | ToggleRecord | なし |
| OBS-OP-004 | obs.toggleMute | ToggleInputMute | inputName = source |
| OBS-OP-005 | obs.setSourceVisibility | GetSceneItemList → SetSceneItemEnabled | sceneName = scene、sceneItemId、sceneItemEnabled = visible |
| OBS-OP-006 | ObsController.getStatus() | GetStreamStatus および GetRecordStatus | なし。各応答の outputActive を使用する。 |

名前空間なしの既存別名についても従来どおり扱う。シーン名および入力名による指定を維持し、後発の UUID パラメーターを必須としない。トグル操作の応答に状態フィールドが存在することだけに依存せず、配信・録画状態は取得 API で確認する。特に v5.0.0 の ToggleRecord には outputActive 応答フィールドの規定がない。

### 10.2 ソース表示・非表示の対象解決

対象を一意に特定できる場合のみ操作する B 案を採用する。既存 I/F の scene、source、visible を使用する。

1. GetSceneItemList に sceneName = scene を指定し、対象シーン直下の sceneItems を取得する。
2. sourceName が source と一致する項目を抽出する。
3. 一致件数が 1 件の場合のみ、当該項目の sceneItemId を使用して SetSceneItemEnabled を送信する。
4. 一致件数が 0 件または複数件の場合、変更要求を送信せずエラーを通知する。対象取得に失敗した場合も変更要求を送信しない。

| 一致件数 | 結果 |
|---|---|
| 0 | 対象なし。操作を拒否する。 |
| 1 | 対象の sceneItemId で表示状態を設定する。 |
| 2 以上 | 対象不明確。操作を拒否する。 |

最初の一致項目を暗黙的に選択する GetSceneItemId の既定検索や、一致項目すべてへの操作は採用しない。検索は指定シーン直下に限定し、グループ内・入れ子のシーン内部への再帰探索は第1工程の対象外とする。

対象解決から変更要求までの間に接続が切り替わった場合は、以前の接続で取得した sceneItemId を新しい接続へ送信しない。操作要求の自動再送を行わない。OBS 側で同時にシーン構成を変更した場合、一覧取得と変更は原子的な一処理ではないため、一意性は一覧取得時点の判断である。詳細なエラーコード等は後続設計で規定する。

### 10.3 参照元

- [OBS WebSocket 公式プロトコル v5.0.0](https://github.com/obsproject/obs-websocket/blob/5.0.0/docs/generated/protocol.md)
- [比較参照版 920bef75](https://github.com/obsproject/obs-websocket/blob/920bef75e5f280ab8072e1b410ab75e7f4fd743d/docs/generated/protocol.md)
- [GetSceneItemList の実装 v5.0.0（sceneItemId・sourceName の確認）](https://github.com/obsproject/obs-websocket/blob/5.0.0/src/utils/Obs_ArrayHelper.cpp)
- [Komadori Control Core（参照コミット eb2c7ca）](https://github.com/mayusaki3/Komadori/blob/eb2c7ca6926341d2dac3c45b1fa0c17e66c2bffa/OBS/panel_system/src/control-core.ts)

## 11. 複数アクション実行時のエラー処理（確定）

OBS-REQ-012、013、015、017 に対応する。OBS 操作失敗後は同一ボタン押下の後続 OBS 操作のみ中止し、OBS 非依存アクションを継続する B 案を採用する。

### 11.1 実行規則

| 規則 ID | 条件 | 処理 |
|---|---|---|
| OBS-ERR-001 | 複数アクションの実行 | 既存の定義順に実行する。 |
| OBS-ERR-002 | 既知の OBS 操作エラー（未接続、対象解決失敗、OBS による操作拒否、タイムアウト、通信断による結果不明等） | 当該アクションの失敗または結果不明を通知し、同一ボタン押下内の残りの OBS 操作を抑止する。 |
| OBS-ERR-003 | OBS 操作の抑止中に後続 HTTP 操作・ページ切替が存在する | OBS 非依存のアクションとして、元の定義順で実行を継続する。 |
| OBS-ERR-004 | 同一ボタン押下内で抑止された OBS 操作 | OBS へ送信せず、接続が復旧しても当該アクションを再開しない。 |
| OBS-ERR-005 | 別のボタン押下 | 前回押下の抑止状態を引き継がない。新たな操作はその時点の接続状態に従って評価する。 |
| OBS-ERR-006 | 想定外のプログラム例外 | 既存の UNEXPECTED_ERROR の処理に従い、そのボタン押下の残りのアクションを中止する。 |
| OBS-ERR-007 | HTTP 操作の失敗、未知のアクション、その他の既存エラー | 既存の処理規則を維持する。 |

OBS 操作は第10節の5種類の操作（既存の別名を含む）を指す。抑止状態は単一の button.click 処理に所属し、接続状態やシステム全体の状態として保持しない。実行済みアクションを取り消す処理は今回の対象外とする。

例：シーン切替 → 録画切替 → HTTP GET → ページ切替の定義で、シーン切替が既知の OBS 操作エラーとなった場合、録画切替を送信せず HTTP GET とページ切替を順に処理する。失敗操作の再送、抑止操作の再開は行わない。

### 11.2 エラー処理の責務と互換性

- OBS Controller は通信ライブラリ由来の既知の操作エラーを識別可能な形式に変換する。Control Core はその分類に基づき、OBS 操作のみの抑止と非依存アクションの継続を判断する。
- 未接続・操作拒否・タイムアウト等と、送信済み操作の結果不明を区別する。抑止した操作を成功とは扱わない。
- 既存の error メッセージ形式と既存エラーの扱いを維持する。具体的な追加エラーコード、通知粒度、共通エラー型は公開インターフェース具体化で定める。通知・ログには認証情報を含めない。
- 現行 Control Core では OBS 操作からの例外は handleMessage の UNEXPECTED_ERROR に達し、残りのアクションを中止する。本節は既知の OBS 操作エラーに限ってその動作を変更するものである。
- 既存テストを維持し、失敗位置、後続 OBS 操作の抑止、HTTP・ページ切替の継続、別押下への非伝播、想定外例外の中止を検証対象とする。

参照：[パネルシステム機能仕様](01_パネルシステム機能仕様.md)、[実装コンポーネント仕様](03_実装コンポーネント仕様.md)、[Control Core（API 対応付け時点）](https://github.com/mayusaki3/Komadori/blob/eb2c7ca6926341d2dac3c45b1fa0c17e66c2bffa/OBS/panel_system/src/control-core.ts)。

## 12. OBS 状態取得・整合性管理（確定）

OBS-REQ-005、011、012、013、015、017 および第7.5節、第9.2節、第10.1節に対応する。イベントを契機として状態取得 API により実状態を取得し直す B 案を採用する。定期ポーリングは第1工程の対象外とする。

### 12.1 状態の取得と管理

OBS Controller は配信・録画の状態をそれぞれ独立して保持する。GetStreamStatus と GetRecordStatus の成功応答に含まれる boolean 型の outputActive を使用し、true を ACTIVE、false を INACTIVE とする。初期状態、取得失敗、応答値が不正で状態を確認できない場合、通信断・終了時は該当状態を UNKNOWN とする。配信と録画の取得成否を混同しない。

StreamStateChanged、RecordStateChanged を受信できるようにする。イベントの値を保持状態へ直接反映せず、各イベントを該当状態の再取得の契機とする。OBS 本体や別クライアントからの操作による変化にも対応する。

| 規則 ID | 契機 | 配信状態 | 録画状態 |
|---|---|---|---|
| OBS-STATUS-001 | 初回接続・再接続確立 | 取得 | 取得 |
| OBS-STATUS-002 | 配信トグル成功 | 再取得 | 変更なし |
| OBS-STATUS-003 | 録画トグル成功 | 変更なし | 再取得 |
| OBS-STATUS-004 | StreamStateChanged | 再取得 | 変更なし |
| OBS-STATUS-005 | RecordStateChanged | 変更なし | 再取得 |
| OBS-STATUS-006 | 配信・録画操作結果不明 | 影響する状態を UNKNOWN とし、通信利用可能時に再取得 | 影響する状態を UNKNOWN とし、通信利用可能時に再取得 |
| OBS-STATUS-007 | 明示的な状態取得指示 | 取得 | 取得 |
| OBS-STATUS-008 | 通信切断・終了 | UNKNOWN | UNKNOWN |

OBS-STATUS-006 は配信操作なら配信状態、録画操作なら録画状態を対象とする。通信断の場合は OBS-STATUS-008 を適用し、再接続後は OBS-STATUS-001 を適用する。シーン、ミュート、ソース表示状態の恒常的な保持・UI 反映は第1工程の対象外であり、これらの操作結果不明の確認方法は公開インターフェース具体化で整理する。状態取得は操作の成否を遡って保証するものではない。トグル等の操作を自動再送しない。

### 12.2 整合性制御

| 規則 ID | 処理 |
|---|---|
| OBS-STATUS-009 | 配信・録画の状態取得は独立させ、一方の取得失敗はもう一方に波及させない。 |
| OBS-STATUS-010 | 以前の接続の応答やイベントを無効とし、再接続後の保持状態を上書きさせない。 |
| OBS-STATUS-011 | 同一状態を対象とする重複取得要求を集約する。 |
| OBS-STATUS-012 | 取得中の新たな状態変化を取りこぼさず、必要に応じて再取得する。 |
| OBS-STATUS-013 | 取得失敗時は該当状態を UNKNOWN とし、INACTIVE を代入しない。取得失敗だけで必ず接続を切るものではない。 |
| OBS-STATUS-014 | 取得失敗後、新イベント・明示的取得指示・再接続等の取得契機が発生するまで UNKNOWN が継続し得る。周期的なポーリングや操作再送を行わない。 |

接続世代、取得要求・イベントの識別および集約の具体的な実装方式は、公開インターフェース具体化で規定する。接続の切替時には保留中の取得処理を新しい接続の状態へ反映しない。取得中に状態変化が生じた場合、古い取得結果を最終的な確認結果としない。

### 12.3 範囲・互換性および検証

- 第1工程では内部状態管理までを対象とし、Dock UI・Stream Deck の状態表示、既存 status.update 等の表示連動の拡張は第2工程とする。
- 既存 ObsController.getStatus()、Control Core の OBS_STATUS_FAILED 等との互換性を維持する。三値状態の公開形式、部分取得失敗時の通知、明示的取得指示の入口は後続の公開インターフェース具体化で定義する。
- 単体テストで初回・再接続、各取得契機、部分失敗、応答不正、切断・終了、遅延応答、イベントとの競合、重複取得抑止、操作の非再実行を検証する。

参照：[OBS WebSocket 公式プロトコル v5.0.0](https://github.com/obsproject/obs-websocket/blob/5.0.0/docs/generated/protocol.md)（GetStreamStatus、GetRecordStatus、StreamStateChanged、RecordStateChanged）。

## 13. 後続設計（未確定）

1. Panel Server のアクセス制御。
2. 終了処理。
3. 設定スキーマ・公開インターフェースの具体化および統合設計レビュー。

後続設計とテストケースを確定してから実装する。

---

[目次](../../目次.md) > [OBS 関連ドキュメント インデックス](../目次（OBS%20関連ドキュメント）.md) > [パネルシステム概要](00_パネルシステム概要.md) > [OBS 実連携 第1工程 要件定義](06_obs_connection_requirements.md) > OBS 実連携 第1工程 詳細設計
