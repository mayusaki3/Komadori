[目次](../目次.md) > OBS 関連ドキュメント インデックス

# OBS 関連ドキュメント インデックス

本ディレクトリは、OBS を用いた配信・録画運用と、その拡張機能に関する仕様と手順を管理する。

## 1. 共通

- OBS 本体のバージョン前提
- OBS WebSocket 利用方針
- ディレクトリ構成と命名ルール
- 外部ツール（Stream Deck 等）との連携ポリシー

## 2. モジュール別ドキュメント

### 2.1 パネルシステム（panel_system）

共通 JSON 定義に基づき、以下を同期制御する仕組み。

- OBS の Custom Browser Dock 上の仮想パネル
- Stream Deck（3x5）上の物理ボタン
- OBS WebSocket / 外部 HTTP API 呼び出し

詳細:
- [パネルシステム概要](panel_system/00_パネルシステム概要.md)
- [パネルシステム機能仕様](panel_system/01_パネルシステム機能仕様.md)
- [OBS 実連携 第1工程 要件定義](panel_system/06_obs_connection_requirements.md)
- [OBS 実連携 第1工程 詳細設計](panel_system/07_obs_connection_design.md)
- [panel.json 仕様](panel_system/02_panel_json仕様.md)
- [実装コンポーネント仕様（要約）](panel_system/03_実装コンポーネント仕様.md)

### 2.2 テスト関連

- [パネルシステムの単体テスト・結合テスト方針とケース定義](tests/panel_system/00_test_policy.md)

- [Control Core 単体テストケース定義（外部仕様テスト）](tests/panel_system/01_test_cases_core.md)
- [Dock UI 単体テストケース定義](tests/panel_system/02_test_cases_dock.md)
- [Stream Deck プラグイン 単体テストケース定義](tests/panel_system/03_test_cases_sd_plugin.md)

- [Server 単体テストケース定義](tests/panel_system/05_test_cases_server_unit.md)
- [Server 結合テストケース定義](tests/panel_system/04_test_cases_server_integration.md)
- [パネルシステム 基準版検証結果](tests/panel_system/06_test_results_baseline.md)

## 3. 更新ルール

- 実装変更時は、対応する仕様・テストドキュメントを同一ブランチで更新する。
- JSON 仕様変更時は、バージョンと互換性影響を `panel_system/02_json_format.md` に明記する。

---
[目次](../目次.md) > OBS 関連ドキュメント インデックス
