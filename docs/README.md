# ドキュメント案内

- [こだわりと自慢ポイント（Desktop 版）](highlights.md) — 紹介文や PR に使う、実装してある機能の一覧。
- [要件定義](requirements.md) — 何を作るか、対応 OS、MVP と後続機能。
- [再生の振り返りと発見の仕様](listening-spec.md) — 再生履歴、時期ごとのプレイリスト、おすすめ再生の画面と保存。
- [Desktop の端末バックアップ](desktop-backup-spec.md) — 保存範囲、復元時の照合、サーバー側で次に扱う項目。
- [アーキテクチャ設計](architecture.md) — Desktop / mobile / backend / Qi Drive の役割、DB、API。
- [Backend 実装リファレンス](backend.md) — 実装済み API、DB、タグ読み取り、エラー、設定。
- [デザインシステム](design.md) — Desktop UI の見た目とデザイントークン。
- [仕様・オートミックスと音量ノーマライズ](playback-spec.md) — 波形から決めるつなぎ方、ノーマライズの数字、本物の曲での検証の結果と道具。
- [仕様・ダウンロード品質とスマートダウンロード](download-spec.md) — F25・F26 の数字と理由、しくみ、配備。
- [仕様（案）・ドラッグでアップロード](upload-spec.md) — どの端末からでも曲を入れられるようにする要件の案（実装は確認待ち）。
- [開発ノート・固定した一覧見出しの隙間](issue/sticky-header-gap.md) — 実機で撮れた症状、余白と背景の原因、再確認の手順。
- [教科書](textbook/README.md) — 実装の流れと設計判断の学習用資料。
- [用語集](glossary.md) — リポジトリ内の技術用語。
- [変更履歴](../CHANGELOG.md) — 変更の記録。

## いまの構成

- `apps/desktop/` — Tauri / React / Rust の Desktop アプリ。
- `apps/android/` — Kotlin アプリの予定地。
- `apps/ios/` — Swift アプリの予定地。
- `server/` — Rust API と SQLite カタログ。Linux で動かす。

Desktop には接続設定、曲の登録・一覧・再生とデモモードがあります。Android / iOS は配置先と README のみです。backend は Windows のローカル Qi Drive で基本の結合確認を実施済みです。API の現状は [アーキテクチャ設計](architecture.md#初期カタログ-api) と [backend README](../server/README.md) を参照してください。
