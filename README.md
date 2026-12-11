# Muj¡c@

自分のサーバーに保存した音楽を、パソコンとスマートフォンで再生する音楽アプリです。
音声ファイルはサーバーのフォルダに保存したまま、アプリから参照して再生します。

![ホーム画面](docs/images/pc-home.jpg)

<p align="right"><sub>※ 画面の曲名・アーティスト名・ジャケットは架空のものです。</sub></p>

## 主な機能

| 機能 | 概要 |
|---|---|
| ライブラリ再生 | アルバム、アーティスト、ジャンル、曲の一覧から再生。プレイリスト、お気に入り、再生履歴は端末間で共有 |
| 画面演出（D.P.G.K.モード） | 拍と曲の盛り上がりに連動して、光と模様を描画 |
| オフライン再生 | 曲を端末に保存し、通信なしで再生 |
| 音楽クイズ | イントロクイズ、曲当てクイズ、アーティスト検定 |

| 再生画面 | D.P.G.K.モード |
|---|---|
| ![再生画面](docs/images/pc-now.jpg) | ![D.P.G.K.モードの再生画面](docs/images/dpgk-standard.jpg) |

<p>
  <img src="docs/images/phone-home.jpg" width="240" alt="スマートフォンのホーム画面">
  <img src="docs/images/phone-albums.jpg" width="240" alt="スマートフォンのアルバム一覧">
  <img src="docs/images/phone-now.jpg" width="240" alt="スマートフォンの再生画面">
</p>

## システム構成

```mermaid
flowchart LR
  subgraph host["サーバー（Linux）"]
    music[("音楽フォルダ")]
    server["Muj¡c@ サーバー"]
    db[("カタログ<br>曲の情報・プレイリスト・記録")]
    music <--> server
    server <--> db
  end
  server <-->|VPN| desktop["Windows・Mac アプリ"]
  server <-->|VPN| android["Android アプリ"]
  server <-->|VPN| pwa["ブラウザー版（PWA）"]
```

サーバーにはユーザー認証がありません。インターネットに公開せず、VPN 内で使用してください。

## 対応端末

| 端末 | 提供形態 | 状況 |
|---|---|---|
| Windows・Mac | デスクトップアプリ | 提供中 |
| iPhone・iPad・Android | ブラウザー版（PWA） | 提供中 |
| Android | ネイティブアプリ | 開発中（[PWA との違い](apps/android/README.md)） |
| iPhone・iPad | ネイティブアプリ | 未着手 |

## セットアップ

| 手順 | 作業 | 参照 |
|---|---|---|
| 1 | サーバーを構築する | [サーバー構築ガイド](docs/server-setup.md) |
| 2 | アプリをインストールする | [インストーラー](docs/installer.md)、[スマートフォンからの利用](docs/server-setup.md#6-スマートフォンからの利用) |
| 3 | サーバーに接続し、曲を取り込む | [使い方マニュアル](docs/manual.md) |

## ドキュメント

| 文書 | 内容 |
|---|---|
| [使い方マニュアル](docs/manual.md) | アプリの操作方法 |
| [サーバー構築ガイド](docs/server-setup.md) | サーバーの構築と運用 |
| [機能詳細](docs/features.md) | 各機能の仕様 |
| [エフェクト一覧](docs/effects.md) | 曲間の処理と画面演出 |
| [Muj¡c@ の特長](docs/highlights.md) | 製品の特長 |
| [ドキュメント一覧](docs/README.md) | 設計書と開発資料 |
| [変更履歴](CHANGELOG.md) | バージョンごとの変更内容 |

## 開発

| ディレクトリ | 内容 | 使用技術 |
|---|---|---|
| `apps/desktop` | デスクトップアプリ、ブラウザー版 | Tauri v2、React、TypeScript、Rust |
| `apps/android` | Android アプリ | Kotlin、Jetpack Compose、Media3 |
| `apps/ios` | iOS アプリ（予定） | Swift |
| `server` | API サーバー、カタログ | Rust、SQLite |

```bash
cd apps/desktop
npm install
npm run tauri dev   # アプリの起動
npm test            # テストの実行
```

開発環境の要件は、Tauri の [Prerequisites](https://tauri.app/start/prerequisites/) を参照してください。
