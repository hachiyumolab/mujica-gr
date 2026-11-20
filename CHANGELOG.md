# 変更履歴（CHANGELOG）

このプロジェクトの主な変更を、新しいものから順に記録します。
バージョンは「大きな変更 . 機能追加 . 修正」の3つの数字で表します（例：`0.1.0`）。
分類は 追加 / 変更 / 修正 / 削除 を使います。

---

## [Unreleased]（未リリース）

### 変更
- クライアント構成を `apps/desktop`（Tauri）、`apps/android`（Kotlin）、`apps/ios`（Swift）に整理。Even G2 / R1 の操作は Android / iOS アプリに含める方針に変更。
- 音声データは Qi Drive に残し、Desktop から参照とファイルタグを Mujica の共有カタログへ登録する方式に変更。ライブラリ登録解除では Qi Drive の実ファイルを削除しない。
- Linux 向け Rust バックエンドを追加。SQLite カタログ、Qi Drive からの一時ストリームによる音声タグ読み取り、曲一覧・登録・再スキャン・再生中継・登録解除 API、Dockerfile を実装。
- Backend の曲一覧 API に部分一致検索・ページングを追加し、最大 100 曲の一括取り込み API を追加。
- 曲の参照切れの記録、埋め込みジャケットの保存と配信、Mujica での単一 HTTP Range の代替処理を追加。
- Rust の依存バージョンをロックし、パス検証とカタログ操作の基本テストを追加。
- 移動・改名した曲の新しい Qi Drive パスを指定し、曲 ID を維持して参照先とタグを更新する API を追加。
- 共有プレイリスト、再生履歴、Qi Drive のフォルダ一覧を取得する API を追加。
- フォルダの再帰取り込みジョブと、進捗・失敗一覧の API を追加。
- 取り込みジョブの取り消し・未処理項目からの再開を追加し、アプリ名を「Mujic@ GR」に統一。
- プロジェクトを立ち上げ：アプリ名を「Mujic@ GR」（識別子 `com.hachiyumolab.mujica-gr`、リポジトリ名 `mujica-gr`）に設定。
- 要件定義の初版（`docs/requirements.md`）を記入。当時の初期案は Mac のストリーミング再生を MVP とし、iPhone と EvenG2 操作を後続に置いていた（現在の要件は本履歴より後の更新を反映）。

### 追加
- アプリシェルUI（サイドバー・レスポンシブ・ライト/ダークテーマ）。
- デザインシステム（初期配置は `src/index.css`。現在は `apps/desktop/src/index.css`。仕様は `docs/design.md`、見本は `docs/styleguide.html`）。
- 学習用ドキュメント（`docs/glossary.md`）と、要件/設計の穴埋めテンプレ。

### 削除
- テンプレートのサンプル（`items` テーブル・`db.rs`・一覧画面・サンプルのナビ項目）。
