# ドキュメント案内

- [要件定義](requirements.md) — 何を作るか、対応 OS、MVP と後続機能。
- [アーキテクチャ設計](architecture.md) — Desktop / mobile / backend / Qi Drive の役割、DB、API。
- [Backend 実装リファレンス](backend.md) — 実装済み API、DB、タグ読み取り、エラー、設定。
- [デザインシステム](design.md) — Desktop UI の見た目とデザイントークン。
- [教科書](textbook/README.md) — 実装の流れと設計判断の学習用資料。
- [用語集](glossary.md) — リポジトリ内の技術用語。
- [変更履歴](../CHANGELOG.md) — 変更の記録。

## いまの構成

- `apps/desktop/` — Tauri / React / Rust の Desktop アプリ。
- `apps/android/` — Kotlin アプリの予定地。
- `apps/ios/` — Swift アプリの予定地。
- `server/` — Rust API と SQLite カタログ。Linux で動かす。

Desktop は Mujica API に接続してフォルダ閲覧、曲の登録、一覧と再生を行う画面を実装しています。Android / iOS の実装はまだ始まっていません。backend は Windows のローカル Qi Drive で基本の結合確認を実施済みです。API の現状は [アーキテクチャ設計](architecture.md#初期カタログ-api) と [backend README](../server/README.md) を参照してください。
