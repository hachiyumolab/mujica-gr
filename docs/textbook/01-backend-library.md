# 1. 音楽ライブラリのバックエンド

この章では、Qi Drive 上の音声を Mujica のライブラリに登録して再生するまでを説明します。

## 1. 音声とカタログは別のもの

音声ファイルは Qi Drive に置いたままです。Mujica の SQLite に保存するのは、Qi Drive の相対パスと、ファイルから読んだタグ・音声特性です。ライブラリの登録解除は DB の行を消すだけで、Qi Drive の削除 API は呼びません。

```text
Qi Drive: 音声ファイル本体
Mujica DB: 相対パス + title / artist / album などのタグ + duration / codec など
```

このため、Mujica の DB を消しても Qi Drive の音声は残ります。一方、Qi Drive 側でファイルを移動・改名すると、保存済みのパス参照では見つからなくなります。自動で追跡する機能はまだありません。

## 2. 登録の流れ

1. Desktop が Qi Drive の一覧 API を使い、ユーザーにファイルを選ばせる。
2. Desktop が `POST /api/v1/library/tracks` に Qi Drive 内の相対パスを送る。
3. Mujica backend が `QI_DRIVE_URL` で指定された Qi Drive の `GET /api/v1/content` からファイルを読み取る。
4. 音声は OS の一時領域に書き、Lofty でタグを解析する。
5. title や artist などのタグと相対パスを SQLite に登録する。
6. 解析用一時ファイルを破棄する。音声は Mujica の永続領域に残らない。

タグが空のファイル名を曲名として代用することはしません。タグが欠けていれば、その項目は `null` で返します。同じパスを再登録すると既存のカタログ情報を更新します。

## 3. SQLite カタログ

スキーマは `server/src/database.rs` にあります。`tracks` の主な列は次の通りです。

| 列 | 意味 |
|---|---|
| `id` | Mujica 内の曲 ID |
| `source_path` | Qi Drive 保存ルートからの相対パス。一意 |
| `title`, `artist`, `album_artist`, `album`, `genre` | 音声ファイルのタグ |
| `year`, `track_number`, `disc_number` | タグ内の数値情報 |
| `duration_ms`, `format`, `bitrate_kbps`, `sample_rate_hz`, `channels` | 音声ファイルの特性 |
| `file_size` | 登録時に読んだファイルサイズ |
| `added_at`, `updated_at` | カタログへの登録・更新日時 |

DB の版は SQLite の `user_version` で管理します。現在はバージョン 7 で、曲、プレイリスト、再生履歴、取り込みジョブと再開用の対象一覧を保存します。

## 4. API

| 操作 | API | 効果 |
|---|---|---|
| 疎通確認 | `GET /api/v1/health` | サービス名とバージョンを返す |
| 曲一覧 | `GET /api/v1/library/tracks?q=&limit=&offset=` | 検索・ページングしたカタログを返す |
| 1曲取得 | `GET /api/v1/library/tracks/{id}` | カタログの1行を返す |
| 登録・更新 | `POST /api/v1/library/tracks` | パスを受けて Qi Drive からタグを読み直す |
| 一括登録 | `POST /api/v1/library/tracks/import-batch` | 最大 100 パスを順に処理し、曲単位の結果を返す |
| フォルダ登録 | `POST /api/v1/import-jobs` | フォルダ以下を非同期で取り込み、ジョブ ID から進捗を確認する |
| 再スキャン | `POST /api/v1/library/tracks/{id}/rescan` | 登録済みパスのタグと特性を読み直す |
| 再リンク | `POST /api/v1/library/tracks/{id}/relink` | 指定した移動先を読み、曲 ID を保って参照先を更新する |
| 移動先候補 | `GET /api/v1/library/tracks/{id}/relink-candidates` | 同名ファイルを検索し、サイズと登録状態を確認する |
| 再生 | `GET /api/v1/library/tracks/{id}/audio` | Qi Drive の音声をクライアントへ中継する |
| ジャケット | `GET /api/v1/library/tracks/{id}/cover` | カタログに保存された JPEG または PNG を返す |
| 登録解除 | `DELETE /api/v1/library/tracks/{id}` | カタログの行だけを削除する |

登録解除の handler は `database::delete` のみを呼ぶため、Qi Drive のファイルを消しません。

## 5. タグ形式と限界

タグ解析には [Lofty](https://docs.rs/lofty/latest/lofty/) を使います。初期実装では ID3、Vorbis Comments、MP4/iTunes metadata、RIFF INFO などから一般的な曲情報を読みます。読み取ったフィールドは title、artist、album artist、album、genre、year、track number、disc number です。

登録と再スキャンでは、埋め込みの JPEG または PNG から5 MiB 以下の表紙を優先して1枚保存します。

## 6. 再生中継とシーク

音声 API は本文を少しずつ中継します。Range と If-Range は Qi Drive に渡します。Qi Drive が Range を無視して長さの分かる非圧縮の本文を返す場合、Mujica は単一範囲の先頭まで読み飛ばし、その範囲だけを 206 で返します。ファイル後方へのシークでは上流の転送量が増えます。条件付きの範囲要求は Qi Drive に委ねます。

タグ解析では Lofty が Seek 可能なファイルを必要とするため、登録中に限り音声を一時ファイルへ完全に書きます。大きな曲では一時ディスク容量と Qi Drive からの転送時間が必要です。

## 7. 設定とネットワーク

| 環境変数 | 既定値 | 役割 |
|---|---|---|
| `MUJICA_BIND` | `127.0.0.1:3920` | API の待受アドレス |
| `MUJICA_DATABASE_PATH` | `./data/mujica.sqlite3` | カタログ DB の保存先 |
| `QI_DRIVE_URL` | `http://127.0.0.1:9191` | backend から見た Qi Drive の URL |

別端末から使うときは Linux ホストの Tailscale IP に bind し、tailnet 内に限定します。独自ユーザー認証はまだありません。Docker 利用時は DB 用 `/data` volume を永続化し、ホスト側のポート公開先を Tailscale IP に限定してください。

## 8. まだ実装していないこと

- Qi Drive 内で改名されたファイルの候補検出。同名ファイルの候補検索と、選択したパスへの再リンクは利用できます。
- Qi Drive 側で直接バイト範囲を返す処理。
- 複数の Qi Drive サーバーの登録。
- ユーザー認証。再生履歴はクライアントが再生開始時に API へ通知する必要があります。
