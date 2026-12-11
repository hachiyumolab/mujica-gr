# Muj¡c@

自宅のサーバーに置いた音楽を、パソコンとスマホで聴くための音楽アプリです。
曲のファイルはサーバーのフォルダに置いたままで、アプリはそれを読んで再生します。

![ホーム画面](docs/images/pc-home.jpg)

<sub>文書内の画面の曲・アーティスト・ジャケットは、すべて撮影用に作った架空のものです。</sub>

## できること

- **手持ちの曲を再生。** アルバム、アーティスト、ジャンル、曲の一覧から探して再生します。プレイリスト、お気に入り、再生履歴は端末の間で共有します。
- **曲をつないで流す。** AutoMix は曲の終わりと始まりを測って重ねます。Dpgk-Remix は DJ の 9 つの技でつなぎます。
- **画面が音に合わせて動く。** D.P.G.K.モードをオンにすると、拍や盛り上がりに合わせて光と模様が動きます。
- **外でも聴ける。** 曲を端末に保存しておけば、通信なしで再生できます。
- **曲で遊ぶ。** イントロクイズ、曲当てクイズ、アーティスト検定があります。

| 再生画面 | D.P.G.K.モード |
|---|---|
| ![再生画面](docs/images/pc-now.jpg) | ![D.P.G.K.モードの再生画面](docs/images/dpgk-standard.jpg) |

スマホでは、画面の下のタブで操作します。

<p>
  <img src="docs/images/phone-home.jpg" width="240" alt="スマホのホーム">
  <img src="docs/images/phone-albums.jpg" width="240" alt="スマホのアルバム一覧">
  <img src="docs/images/phone-now.jpg" width="240" alt="スマホの再生画面">
</p>

## しくみ

```mermaid
flowchart LR
  subgraph home["自宅のサーバー（Linux）"]
    music[("音楽フォルダ")]
    server["Muj¡c@ サーバー"]
    db[("カタログ<br>曲の情報・プレイリスト・記録")]
    music <--> server
    server <--> db
  end
  server <-->|VPN| desktop["Windows・Mac のアプリ"]
  server <-->|VPN| android["Android アプリ"]
  server <-->|VPN| pwa["ブラウザー版（スマホ・タブレット）"]
```

サーバーはインターネットに公開せず、VPN の中だけで使います。ログインの機能はありません。

## 対応している端末

| 端末 | 使い方 | 状態 |
|---|---|---|
| Windows・Mac | インストールするアプリ | 利用できます |
| iPhone・iPad・Android | ブラウザー版（ホーム画面に追加） | 利用できます |
| Android | ネイティブアプリ | 開発中です（[PWA との違い](apps/android/README.md)） |
| iPhone・iPad | ネイティブアプリ | これから作ります |

## はじめる

1. サーバーを用意します：[サーバーの建て方](docs/server-setup.md)
2. アプリを入れます：[インストーラー](docs/installer.md)（スマホは[ホーム画面に追加](docs/server-setup.md#6-スマホから使う)）
3. 接続して曲を取り込みます：[使い方マニュアル](docs/manual.md)

## ドキュメント

| 読みたいこと | 文書 |
|---|---|
| 画面の使い方 | [使い方マニュアル](docs/manual.md) |
| サーバーの用意と運用 | [サーバーの建て方](docs/server-setup.md) |
| 機能ごとのしくみ | [機能の解説](docs/features.md) |
| 曲のつなぎと画面の演出の種類 | [エフェクト図鑑](docs/effects.md) |
| このアプリの特長 | [Muj¡c@ の特長](docs/highlights.md) |
| 開発の資料 | [ドキュメント一覧](docs/README.md) |
| 変更の記録 | [CHANGELOG](CHANGELOG.md) |

## 開発

| フォルダ | 中身 | 技術 |
|---|---|---|
| `apps/desktop` | Windows・Mac のアプリと、ブラウザー版 | Tauri v2、React、TypeScript、Rust |
| `apps/android` | Android アプリ | Kotlin、Jetpack Compose、Media3 |
| `apps/ios` | iPhone・iPad アプリ（予定） | Swift |
| `server` | API とカタログ | Rust、SQLite |

```bash
cd apps/desktop
npm install
npm run tauri dev   # アプリを起動
npm test            # テスト
```

アプリの開発に必要な道具は、Tauri の [Prerequisites](https://tauri.app/start/prerequisites/) を参照してください。
