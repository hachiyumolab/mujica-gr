# CLAUDE.md — プロジェクト開発ルール（テンプレート）

このファイルは、このプロジェクト固有の開発ルールです。
新しいアプリを始めるときは、`{{ }}` の部分を埋めて自分のプロジェクト用に書き換えてください。
（グローバルな個人ルール `~/.claude/CLAUDE.md` があれば、それに加えて適用されます。）

---

## プロジェクト概要（1行）
Qi Drive（自宅サーバー）の音楽を、Windows / macOS / Android / iPhone / iPad で再生する自分専用の音楽アプリ（アプリ名：Mujic@ GR）。Even G2 / R1 は Android / iOS アプリから操作する。

- 企画：[`README.md`](README.md)
- 要件（何を作るか）：[`docs/requirements.md`](docs/requirements.md)
- 設計（どう作るか）：[`docs/architecture.md`](docs/architecture.md)
- 変更履歴：[`CHANGELOG.md`](CHANGELOG.md)

---

## 技術スタック
| 領域 | 技術 |
|---|---|
| Desktop | `apps/desktop`: Tauri v2 + TypeScript / React + Rust |
| Android | `apps/android`: Kotlin（Even デバイス連携を含む） |
| iOS | `apps/ios`: Swift（iPhone / iPad、Even デバイス連携を含む） |
| Backend | `server`: Rust API + SQLite カタログ（Linux） |
| 音声データ | Qi Drive を参照。Mujica に複製しない |

---

## コーディング規約
- コードには **わかりやすい日本語コメント** をつける。
- 命名や書き方は、周囲の既存コードのスタイルに合わせる。
- 不要な `console.log` やデバッグコードを残さない。
- 色は生のhexを直書きせず、必ず **デザイントークン（CSS変数）経由** で参照する。
- 特にテストを厚くする処理：Qi Drive との通信と、再生の操作（再生・停止・曲送り・巻き戻し）。

---

## 開発の進め方
- 大きな変更の前に、何をするかを先に説明する。
- 疑問があれば勝手に進めず、必ず質問する。
- 調査・デバッグはサブエージェントを活用してコンテキストを節約する。
- 会話が長引く前に、重要点をこのリポジトリ内のmdへ定期的に保存・更新する。

---

## 禁止事項
- `git push --force` は絶対にしない。
- `git push` は必ず確認を取ってから（勝手にしない）。
- `rm -rf` などの一括削除はしない。
- `.env` の内容を会話やコードに出力しない。
- main ブランチへ直接コミット・プッシュしない（必ずブランチを切る）。
- `npm install -g` などグローバルインストールは事前確認する。
- `package.json` の依存を無断で追加・削除しない。
- データベースの DROP・TRUNCATE・破壊的マイグレーションは必ず確認してから。
- APIキーや秘密情報をコードにハードコードしない。
- 頼まれていないリファクタリングや整理はしない。

---

## Git / 秘密情報
- コミットメッセージは **1行の日本語でシンプルに**。
- `.env`・DBファイル（`*.sqlite` 等）はコミットしない（`.gitignore` 済み）。
