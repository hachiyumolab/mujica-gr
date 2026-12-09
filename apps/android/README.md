# Android アプリ（Muj¡c@）

Kotlin と Jetpack Compose で作る、Android 向けの音楽アプリです。Muj¡c@ API に接続し、曲を一覧・検索・再生します。

## いまできること
- 接続先（Muj¡c@ の URL）を入れて、接続を確かめて保存する
- 曲の一覧を読む（200 曲ずつ、「続きを読む」で続き）・検索する
- 曲を押して再生する。一時停止・前の曲・次の曲を操作する
- 画面を消しても、別のアプリを使っていても再生を続ける（Media3 の `MediaSessionService`）
- ロック画面や通知の再生操作は、MediaSession を通じて同じ再生を操作する
- プレイリストの一覧と、プレイリストの曲（Muj¡c@ に無い曲は省く）
- プレイリストの作成・名前の変更・削除（削除は曲を消さない。二度押しで実行）、曲を外す
- 曲の「追加」で、どのプレイリストに足すかを選ぶ。プレイリストの中では「↑」「↓」で曲を動かせる
- 曲ごとに「保存」で端末に取り込み、通信がなくても「保存済み」から聴ける（端末に無い曲だけ通信する）
- 端末の音声を選んで「端末から送る」で、Muj¡c@ に送って、音楽フォルダへ保存して登録する。送り先のフォルダは空なら音楽フォルダの直下（同じ内容の曲が既にあれば、保存せずその曲を返す）
- 「取り込み」の画面で、フォルダの中の音声をまとめて取り込む。進み具合を見て、停止・再開できる（動いている間は数秒ごとに読み直す）

## まだできないこと
- Even G2 / R1 からの操作（Even の Android SDK の情報と実機が要る。F12）
- 端末のライブラリへの取り込み（端末だけの曲を端末の中の一覧に入れる）。端末の保存（オフライン再生用）とは別の機能として未対応
- プレイリストの曲を、ドラッグで動かすこと（今は「↑」「↓」で一つずつ動かす）
- 実機での確認（バックグラウンド再生、ロック画面の操作）。これは実機でのテストが必要

## ビルドとテスト
- 必要なもの：JDK 17、Android SDK（Android Studio で入る）、Gradle 8.7
- 単体テスト：`gradle testDebugUnitTest`（URL の組み立てと、応答の読み取り）
- Debug ビルド：`gradle assembleDebug`
- CI（`.github/workflows/ci.yml` の `android` ジョブ）で、単体テストと Debug ビルドを確認する

Gradle ラッパー（`gradlew`）はまだ入れていません。Android Studio で開いたときに作られます。

## 設計の要点
- 通信は `MujicaApi`（Dispatchers.IO で行う）。URL の組み立てと応答の読み取りは、通信と分けてテストする
- 再生は `PlaybackService`（MediaSessionService）が持つ。画面は `MediaController` で操作する
- 接続先は `ConnectionSettings`（SharedPreferences）に保存する
- 平文の HTTP を許している。Muj¡c@ は個人の tailnet の中で動かす前提（認証なし）

関連：要件 `docs/requirements.md` の F10・F11・F12、設計 `docs/architecture.md`。
