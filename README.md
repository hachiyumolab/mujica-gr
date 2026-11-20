# Mujic@GR（mujica-gr）

Qi Drive（自宅サーバー）に保存した自分の音楽を、Mac と iPhone で聴くための、自分専用の音楽アプリです。
Tauri v2 + React + TypeScript + Rust + SQLite で作っています。

> 🎯 **今の目標（MVP）**：Mac で Qi Drive の曲をストリーミング再生する。
> iPhone 対応（バックグラウンド再生）と、EvenG2 からの操作はこのあとのフェーズです。
> 詳しい要件は [`docs/requirements.md`](docs/requirements.md) を見てください。

---

## 開発の準備（初回のみ）

- **Node.js**（推奨：nvm で管理）
- **Rust**（`rustup` でインストール）
- Tauri の前提ツール：公式の [Prerequisites](https://tauri.app/start/prerequisites/) を参照

## 起動

```bash
npm install          # 依存をインストール
npm run tauri dev    # 開発モードで起動（ホットリロードあり）
```

## ビルド（配布用）

```bash
npm run tauri build  # Mac 向けのアプリを生成
```

---

## ドキュメント

- 要件（何を作るか）：[`docs/requirements.md`](docs/requirements.md)
- 設計（どう作るか）：[`docs/architecture.md`](docs/architecture.md)
- デザイン（色・余白のルール）：[`docs/design.md`](docs/design.md)
- 用語集（学習用）：[`docs/glossary.md`](docs/glossary.md)
- 変更履歴：[`CHANGELOG.md`](CHANGELOG.md)

---

## 技術スタック

| 領域 | 技術 |
|---|---|
| アプリ枠 | Tauri v2（Mac first、あとで iPhone） |
| UI | TypeScript + React + Vite |
| 中核ロジック | Rust |
| データ | SQLite（`rusqlite`） |
