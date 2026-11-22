# アーキテクチャ設計（architecture.md）

このドキュメントは **「どう作るか」**（技術構成・データの流れ・データ設計・非機能）をまとめたものです。
「何を作るか」は [`requirements.md`](requirements.md) を参照。

---

## 1. 技術スタック

| 領域 | 技術 | 役割 |
|---|---|---|
| デスクトップ | `apps/desktop` の Tauri v2 + React + TypeScript + Rust | Windows / macOS 向けアプリ。 |
| Android | `apps/android` に Kotlin で実装予定 | Android の画面・再生・バックグラウンド動作・Even デバイス連携。 |
| iOS | `apps/ios` に Swift で実装予定 | iPhone / iPad の画面・再生・バックグラウンド動作・Even デバイス連携。 |
| バックエンド | `server` の Rust API（Linux） | 複数クライアントが使うライブラリカタログを管理する。 |
| カタログ DB | Linux サーバー上の SQLite | Qi Drive 内の音声ファイルへの参照と、読み取ったタグ情報を保存する。 |

---

## 2. データの流れ（レイヤー構成）

目標とするデータフローは、Desktop が Qi Drive 上の音声ファイルを選び、Mujica API にライブラリ登録を依頼する形。Mujica API は参照先とタグ情報をカタログ DB に保存し、各クライアントは同じカタログを読み取る。

```
[Desktop / Android / iOS] --- Mujica API ---> [Linux Mujica Server] ---> [SQLite カタログ]
                                                      |
                                                      +-- フォルダ一覧・音声の取得
                                                      |
                                                      v
                                                [Qi Drive API] ---> [音声ファイル]
```

- **Desktop の画面**（`apps/desktop/src/screens/*.tsx`）は Tauri コマンドを通じ、Mujica API で接続確認、Qi Drive の閲覧、曲の登録・一覧・登録解除を行う。音声とジャケットは、プレーヤーと画像要素から Mujica の配信 URL を参照する。
- **Mujica API**（`server/`）はカタログの追加・取得・登録解除を行う。Qi Drive 上のファイルを変更・削除しない。
- **Qi Drive API** は音声本体の保存元。再生時は Mujica API が Qi Drive から取得してクライアントへ中継する。

Android と iOS はそれぞれネイティブ実装する予定で、Even G2 / R1 の接続・操作も各スマートフォンアプリの機能とする。Even 専用の独立アプリは設けない。iPad は iOS アプリの対応デバイスに含める。

画面は API を通してカタログを扱い、サーバーが SQLite への読み書きを担当する。画面と DB を直接結び付けない。

---

## 3. データ設計

Mujica のカタログには、Qi Drive 上の音声ファイルを識別する参照先と、音声ファイルから読み取ったタグを保存する。音声本体はコピーしない。

- 表示する曲名・アーティスト・アルバム等は、ファイル内のタグを読み取って使う。ファイル名から曲情報を推測しない。
- タグは一覧表示用のカタログ情報として SQLite に保存する。再スキャン時にファイルのタグを読み直して更新できるようにする。
- 「ライブラリから削除」はカタログの参照を外す操作であり、Qi Drive の削除 API は呼ばない。
- Qi Drive が再生または再スキャン時に 404 を返した場合は参照切れを記録する。同じファイル名の移動先候補を検索し、選択したパスに再リンクする API を提供する。

### マイグレーション
SQLite の `user_version` を使う。バージョン 1 で曲テーブル、2 で参照切れとジャケット、3 でプレイリスト、4 で再生履歴、5 でフォルダ取り込みジョブ、6 で取り消しと再開のための対象一覧、7 で失敗項目の再試行を追加する。

---

## 4. UI設計（アプリシェル）

- **サイドバー**：ライブラリ・Qi Drive・取り込み状況・接続設定のナビ項目と「曲を追加」ボタン。
- **レスポンシブ3段階**：
  - 広い（≥1024px）＝全開サイドバー
  - 中間（640〜1023px）＝アイコンだけのレール（クリックで一時展開）
  - モバイル（<640px）＝ドロワー（ハンバーガー＋暗幕）
- **テーマ**：ライト/ダークをトークンで両対応。OS設定（`prefers-color-scheme`）と手動切替（`data-theme`）の両方に追従。
- 詳細な色・余白のルールは [`design.md`](design.md) を参照。

---

## 5. 非機能（テンプレートの前提）

| 分類 | 方針 |
|---|---|
| オフライン | カタログ取得とストリーミングには Mujica / Qi Drive サーバーへの接続が必要。 |
| データ保全 | 音声本体は Qi Drive、共有カタログ DB は Linux Mujica サーバーに保存。 |
| 移植性 | デスクトップは Windows / macOS、モバイルは Android / iOS でそれぞれ提供する。 |
| 拡張性 | 各アプリはネイティブ UI を持ち、Mujica API と再生操作の振る舞いを揃える。 |

---

## 6. 外部連携（Qi Drive）

音楽本体は Qi Drive（自宅サーバー）に置いたままにし、このアプリは再生する側に徹する。

- 接続：Tailscale 内のアドレスに対して、Qi Drive の HTTP API を使う。
- Desktop の登録操作では Mujica が中継する Qi Drive の一覧 API を使い、選択したファイルを読み取り専用で扱う。
- Qi Drive の `GET /api/v1/media` は長さ・コーデック等の技術情報を返すが、曲名・アーティスト等のタグは返さない。
- 初期実装では Mujica サーバーが Qi Drive の `GET /api/v1/content` から一時領域へストリーミングし、Lofty でタグを読み取る。解析後に一時ファイルを破棄し、カタログにはタグ情報と相対パスだけを保存する。
- 音声は Qi Drive から Mujica API を通じてストリーミングする。Qi Drive が Range を無視した場合、Mujica が単一範囲を切り出す。上流の転送量を減らすには Qi Drive 側の Range 対応が必要。
- ファイルの登録解除では Qi Drive API の削除操作を呼ばない。
- フォルダの取り込みは共有サーバーで実行する。Desktop は「取り込み状況」を開いている間だけ読み取りを繰り返し、操作前の古い応答で最新の状態を上書きしない。ウィンドウを閉じたあとも、同じサーバーの履歴から状況を確認できる。

### 初期カタログ API

| Method / path | 動作 |
|---|---|
| `GET /api/v1/health` | Mujica API の稼働確認 |
| `GET /api/v1/source/files?path=` | Qi Drive のフォルダ一覧を中継 |
| `GET /api/v1/library/tracks?q=&limit=&offset=` | 曲一覧。タグ・相対パス等を返す。部分一致検索とページングに対応 |
| `GET /api/v1/library/tracks/{id}` | 1曲の情報を返す |
| `POST /api/v1/library/tracks` | `{"path":"Music/track.flac"}` を受け、Qi Drive から読み取って登録。既存パスならタグ等を更新 |
| `POST /api/v1/library/tracks/import-batch` | 最大 100 個の相対パスを順番に処理し、曲ごとの成功・失敗を返す |
| `/api/v1/import-jobs` | フォルダの再帰取り込みを開始し、進捗と失敗を取得する |
| `POST /api/v1/library/tracks/{id}/rescan` | Qi Drive からタグと音声特性を読み直す |
| `POST /api/v1/library/tracks/{id}/relink` | 移動先パスのタグを読み、曲 ID を維持して参照先を更新する |
| `GET /api/v1/library/tracks/{id}/relink-candidates` | 同名の移動先候補とサイズ・登録状態を返す |
| `GET /api/v1/library/tracks/{id}/audio` | 音声を中継し、上流が対応しない場合は単一バイト範囲を切り出す |
| `GET /api/v1/library/tracks/{id}/cover` | 保存済みジャケットを返す |
| `DELETE /api/v1/library/tracks/{id}` | カタログ行を削除。Qi Drive の音声ファイルは変更しない |
| `/api/v1/playlists` | プレイリストの作成・取得・名前変更・削除と曲順の更新 |
| `/api/v1/history` | クライアントからの再生開始を記録し、履歴を取得する |

タグ読み取りは Lofty が対応する ID3、Vorbis Comments、MP4/iTunes metadata、RIFF INFO 等に依存する。初期カタログは曲名・アーティスト・アルバムアーティスト・アルバム・ジャンル・年・トラック番号・ディスク番号を保持し、タグが存在しない項目は空のままにする。

Mujica API は `MUJICA_BIND` で指定したアドレスに bind する。既定値は `127.0.0.1:3920`。別端末から使う場合は Linux ホストの Tailscale IP に bind する。初期実装は個人用 tailnet 内に限定し、アプリ独自のユーザー認証を持たない。

Desktop の接続設定は Mujica API の URL 一つ。Qi Drive の閲覧と音声の取得先は、Mujica サーバーで環境変数 `QI_DRIVE_URL` に指定する。
- Even G2 / R1 の操作は、接続中の Android / iOS アプリから受け取り、再生・停止・曲送りなどを実行する。SDK の利用条件と必要な操作 API は各ネイティブ実装時に確認する。
- iOS のバックグラウンド再生・ロック画面操作と Android のバックグラウンド再生は、それぞれの OS のネイティブ再生機能で実装・実機検証する。

---

## 7. 参考リンク
- Tauri v2 ドキュメント：https://tauri.app/
- rusqlite：https://docs.rs/rusqlite/

## 8. 実装状況

| 領域 | 状況 |
|---|---|
| Linux backend | カタログ、プレイリスト、再生履歴、タグ読取、音声中継を実装。Mac の一時カタログでテスト音源の登録・中継・範囲取得・登録解除を確認済み。skyrocket に配置し、Mac から Tailscale 経由で Mujica の稼働・Qi Drive の一覧・新規カタログの取得を確認済み |
| Desktop | 接続設定、Qi Drive の閲覧・単曲登録、曲一覧・検索・登録解除、再生操作を実装。デモでブラウザー操作を確認済み。Linux ホスト上の Mujica と実音源での通し確認は未実施 |
| Android / iOS | 配置先と README のみ。ネイティブプロジェクト未作成 |
| Range | Mujica が単一範囲の代替処理を実装。Qi Drive 側の直接対応と実機再生は未確認 |
| 認証 | 未実装。tailnet 内利用を前提とする |
