[目次](../../../目次.md) > [OBS 関連ドキュメント インデックス](../../目次（OBS%20関連ドキュメント）.md) > [パネルシステムの単体テスト・結合テスト方針とケース定義](00_test_policy.md) > Server 単体テストケース定義

# Server 単体テストケース定義

## 1. 対象・目的

- 対象：`OBS/panel_system/src/server/server.ts`（`createPanelServer()`）。
- テストファイル：`OBS/panel_system/tests/server.spec.ts`。
- WebSocket Server の構成、起動、クライアント管理、メッセージ仲介、既定の OBS / HTTP ダミーおよび停止処理を検証する。
- 既存の SV-001〜003 の検証内容を維持する。SV-001 に含まれる main.ts の起動確認は維持するが、main.ts をカバレッジ品質ゲートの対象にはしない。
- 実 WebSocket の停止動作は [Server 結合テストケース定義](04_test_cases_server_integration.md) の SV-IT-001〜004 で別途検証する。

## 2. 検証環境・合格条件

- Node.js / Vitest / V8 カバレッジを使用する。
- WebSocketServer、WebSocket クライアントおよび ControlCore をモック化する。実ポートの待受、実 OBS や外部 HTTP への接続、実設定ファイルの読込は行わない。
- ControlCore に渡される構成情報、各モックの呼出回数・引数・順序、送信内容、停止 Promise の状態を検証する。
- WebSocket の状態、close イベントおよびサーバー停止コールバックはモック側で制御する。イベントの順序確認に固定時間の sleep を使用しない。
- テストごとにモック、スパイ、イベント登録および生成インスタンスを分離し、失敗時も後続テストに影響を残さない。
- SV-001〜015 の全件が成功し、server.spec.ts のみの実行で server.ts の Statements / Branches / Functions / Lines がすべて 100% となることを合格条件とする。
- カバレッジ除外、無意味な呼出しのみのテスト、既存の期待値の緩和による達成は認めない。
- カバレッジ達成のために製品コードの動作仕様を変更しない。実装上の問題が判明した場合は別途検討する。

## 3. テストケース

| ID | 事前条件・操作 | 期待結果 |
|---|---|---|
| SV-001 | main.ts を読み込む | 7345 を指定して WebSocketServer が 1 個生成され、ControlCore.initialize() が 1 回呼ばれる |
| SV-002 | クライアント接続後に正常な button.click と page.switch の JSON を送信する | 各メッセージが解析され、受信順に ControlCore.handleMessage() へ 1 回ずつ渡される |
| SV-003 | 不正 JSON を送信する | 警告が出力され、例外が外部に伝播せず、ControlCore.handleMessage() は呼ばれない |
| SV-004 | オプションを指定せず createPanelServer() を呼び、start() を実行する | 既定ポート 7345 を使用し、既定の config/panel.json のパスを ControlCore に渡す。戻り値の port / core が実際の構成と一致し、起動ログが出力される。start() によるサーバーの二重生成はない |
| SV-005 | ポート、設定パス、OBS、HTTP を指定して createPanelServer() を呼ぶ。ポート 0 も検証する | 指定値が保持される。OBS / HTTP は指定されたインスタンスが ControlCore に渡され、既定のダミーで上書きされない。ポート 0 は既定値に置換されない |
| SV-006 | ControlCore を初期化後、クライアントを順次接続する | 接続ごとに pushPageUpdate() が 1 回呼ばれ、新規クライアントも broadcaster の送信対象となる。互換性用の optional call について、モックに pushPageUpdate() がない場合も接続処理が継続する |
| SV-007 | OPEN 状態の複数クライアントを接続し、ControlCore に渡された broadcaster に page.update を渡す | 全 OPEN クライアントに同一の JSON 文字列を 1 回ずつ送信する。解析後の内容が元メッセージと一致する |
| SV-008 | クライアントが存在しない場合、および OPEN / CONNECTING / CLOSING / CLOSED 状態のクライアントが混在する場合に送信する。OPEN クライアントの close イベント発生後にも送信する | クライアントなしでは例外なく終了する。OPEN 以外には送信しない。close イベントが発生したクライアントは管理対象から除外され、以後送信されない |
| SV-009 | OBS 未指定で生成し、ControlCore に渡された既定の OBS を実行する | setScene / toggleStream / toggleRecord / toggleMute / setSourceVisibility は処理名と指定引数をログに出力し、Promise が正常に完了する。getStatus は streaming: false、recording: false を返す |
| SV-010 | HTTP 未指定で生成し、ControlCore に渡された既定の HTTP の get / post を実行する | HTTP メソッド、URL および POST body がログに出力され、各 Promise が空オブジェクトを返す |
| SV-011 | クライアントなしで stop() を呼ぶ | WebSocketServer.close() が 1 回呼ばれる。停止コールバックの発火前には停止 Promise が完了せず、発火後に完了する |
| SV-012 | 複数の OPEN クライアントを接続し stop() を呼ぶ。サーバー停止コールバックと各 close イベントの順序を入れ替えて検証する | サーバー停止を開始してから各クライアントの close() を要求し、停止コールバックを待つ前に全切断要求を行う。全イベントが揃うまで停止 Promise は未完了であり、揃った後に完了する。停止後の broadcaster は送信しない |
| SV-013 | 接続登録後、close イベントがまだ通知されていない CLOSED 状態のクライアントと OPEN クライアントを混在させて stop() を呼ぶ | CLOSED クライアントには close() を再要求せず、追加の close イベントを待たない。残りのクライアントとサーバーの停止完了後に停止 Promise が完了する |
| SV-014 | 1 クライアントの close() が同期例外を投げ、別クライアントは正常な切断要求を受ける構成で stop() を呼ぶ | 例外が他クライアントへの切断要求を妨げず、stop() から例外が伝播しない。モックから各 close イベントとサーバー停止コールバックを明示的に発火させると停止 Promise が完了する |
| SV-015 | 正常な JSON の受信時、ControlCore.handleMessage() が reject するよう設定し、その後正常なメッセージを送信する | 警告に元の例外が渡され、例外が受信処理の外に伝播しない。後続メッセージは正常に転送される。互換性用の optional call について、モックに handleMessage() がない場合も例外なく受信処理が終了する |

## 4. 停止処理の検証上の制約

- SV-012〜014 では停止 Promise の未完了・完了の両方を検証する。イベント発火順序は決定的に制御する。
- SV-008 / 012 / 013 では、切断通知または停止完了後にモックの readyState を OPEN に設定して再送信を試みる。これは状態フィルタとクライアント管理集合からの削除を区別して確認するための観測操作であり、実 WebSocket の再接続動作を定義するものではない。
- SV-014 は切断要求の同期例外後も他クライアントの処理が継続することを検証するものであり、例外が発生したクライアントの close イベントを製品コードが不要とする仕様ではない。
- close イベントが永久に発生しない場合の強制切断、停止時間上限、停止完了は現行仕様で保証されていない。今回のテストでそれらを保証したものとは扱わない。
- テストが未完了の Promise を放置しないよう、制御するコールバック・イベントを後処理で解放する。Vitest のタイムアウトはテスト失敗の検出用とし、製品の停止 SLA には転用しない。

## 5. 実行方法

リポジトリルートで実行する。

### 5.1 Server 単体テスト・対象モジュールのカバレッジ確認

```powershell
pnpm -C OBS/panel_system exec vitest run tests/server.spec.ts --coverage --coverage.include=src/server/server.ts --coverage.thresholds.lines=100 --coverage.thresholds.functions=100 --coverage.thresholds.branches=100 --coverage.thresholds.statements=100
```

結合テストを含めず、server.ts の全 4 指標が 100% であることを確認する。品質ゲートは対象モジュールのみに適用し、他モジュールのカバレッジを除外してよいという意味ではない。

### 5.2 全体の回帰確認

```powershell
pnpm -C OBS/panel_system build
pnpm -C OBS/panel_system test:coverage
```

既存テストおよび SV-IT-001〜004 を含め全件が成功すること、既存モジュールのカバレッジが低下しないことを確認する。Control Core の Functions の残課題は解消済みである。[パネルシステム 基準版検証結果](06_test_results_baseline.md) を参照する。

---
[目次](../../../目次.md) > [OBS 関連ドキュメント インデックス](../../目次（OBS%20関連ドキュメント）.md) > [パネルシステムの単体テスト・結合テスト方針とケース定義](00_test_policy.md) > Server 単体テストケース定義
