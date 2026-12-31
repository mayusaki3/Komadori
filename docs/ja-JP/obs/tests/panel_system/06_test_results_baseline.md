[目次](../../../目次.md) > [OBS 関連ドキュメント インデックス](../../目次（OBS%20関連ドキュメント）.md) > [パネルシステムの単体テスト・結合テスト方針とケース定義](00_test_policy.md) > パネルシステム 基準版検証結果

# パネルシステム 基準版検証結果

## 1. 検証対象と判定

- 検証対象：Komadori / OBS/panel_system
- ブランチ：develop
- 基準コミット：[1623b5578988a6f12ac22ea67724a39261dc1956](https://github.com/mayusaki3/Komadori/commit/1623b5578988a6f12ac22ea67724a39261dc1956)
- 判定：PASS（現行実装の単体テスト・Server 結合テスト整備工程完了）
- 検証環境：Windows、Node.js / pnpm、Vitest 2.1.9、V8 カバレッジ、Dock UI は jsdom
- 根拠：利用者が提示した Windows 実行ログ 2 件（基準コミット取得・ビルド・単体品質ゲート・全体回帰、および単体品質ゲート・全体回帰の再実行）。別の検証環境でも同基準コミット相当のソースでビルド・全 158 件成功・全 4 指標 100% を確認した。
- 限定事項：Windows の詳細な OS ビルド番号、Node.js の実行バージョンは当該ログから特定していない。本記録は提示された実行結果の集計であり、ログ原本そのものではない。

## 2. テスト結果

| テストファイル | 種別 | 成功 / 総数 | 判定 |
|---|---|---:|---|
| control-core.spec.ts | 単体 | 92 / 92 | PASS |
| dock-ui.spec.ts | 単体（jsdom） | 19 / 19 | PASS |
| streamdeck-core.spec.ts | 単体 | 28 / 28 | PASS |
| server.spec.ts | 単体（SV-001〜015） | 15 / 15 | PASS |
| server.integration.spec.ts | 結合（SV-IT-001〜004） | 4 / 4 | PASS |
| 合計 | 5 ファイル | 158 / 158 | PASS |

単体 154 件、結合 4 件。TypeScript アプリケーションビルドも正常終了した。

Control Core 単体テストのみの品質ゲート（全 4 指標 100%）は基準コミットで確認済み。Server 単体テストのみの品質ゲートは先行コミット [7770923](https://github.com/mayusaki3/Komadori/commit/77709232b3f2dcc5c7781420ad149bbb9c04536f) で 15 件合格・全 4 指標 100% を確認済みであり、基準コミットでは Server の実装・テストに変更がない。基準コミットでの全体回帰においても全件成功した。

## 3. カバレッジ結果（全体回帰）

| 対象（src 相対パス） | Statements | Branches | Functions | Lines |
|---|---:|---:|---:|---:|
| control-core.ts | 100% | 100% | 100% | 100% |
| dock/panel.ts | 100% | 100% | 100% | 100% |
| streamdeck/core.ts | 100% | 100% | 100% | 100% |
| server/main.ts | 100% | 100% | 100% | 100% |
| server/server.ts | 100% | 100% | 100% | 100% |
| All files | 100% | 100% | 100% | 100% |

未カバー行は報告されていない。Dock UI および main.ts は現行の例外方針を維持するが、実測値として全指標 100% を達成した。本記録は [テスト方針](00_test_policy.md) の例外規定を変更するものではない。

## 4. 再現手順

対象コミットを取得済みのリポジトリルートで実行する。別のコミットへ更新した場合は、その SHA と実行結果を別途記録する。

```powershell
git rev-parse HEAD
pnpm -C OBS/panel_system install --frozen-lockfile
pnpm -C OBS/panel_system build
pnpm -C OBS/panel_system exec vitest run tests/control-core.spec.ts --coverage --coverage.include=src/control-core.ts --coverage.thresholds.lines=100 --coverage.thresholds.functions=100 --coverage.thresholds.branches=100 --coverage.thresholds.statements=100
pnpm -C OBS/panel_system exec vitest run tests/server.spec.ts --coverage --coverage.include=src/server/server.ts --coverage.thresholds.lines=100 --coverage.thresholds.functions=100 --coverage.thresholds.branches=100 --coverage.thresholds.statements=100
pnpm -C OBS/panel_system test:coverage
```

上記は今後の再検証用の手順である。Server 単体の独立品質ゲートについては第 2 節の先行検証結果を参照する。個別実行のカバレッジレポートは後続実行で上書きされ得るため、必要な実行ログは個別に保管する。

## 5. 完了範囲と未検証範囲

完了範囲：

- 現行 Control Core、Dock UI、Stream Deck Core、Server の単体検証。
- 実 WebSocket を用いた Server 停止処理の結合検証（SV-IT-001〜004 の定義範囲）。
- Windows での TypeScript ビルドと全体回帰。

未検証・次工程：

- 実 OBS WebSocket との接続・認証・制御・状態取得等の連携。
- OBS Custom Browser Dock 上での表示・操作・同期。
- Stream Deck SDK / ホストアプリおよび実機での表示・操作・同期。
- 実外部 HTTP API との連携。

カバレッジ 100% は、計測対象ソースの各指標の網羅結果である。全入力組合せの正しさ、実機動作、未実装機能または未規定の停止時間上限等を保証するものではない。

次工程では既存の OBS 連携仕様と実装状況を確認し、要件・設計・テストケースを整理したうえで実装に進む。

---

[目次](../../../目次.md) > [OBS 関連ドキュメント インデックス](../../目次（OBS%20関連ドキュメント）.md) > [パネルシステムの単体テスト・結合テスト方針とケース定義](00_test_policy.md) > パネルシステム 基準版検証結果
