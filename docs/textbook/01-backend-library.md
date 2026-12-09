# 1. 音楽ライブラリのバックエンド

この章では、サーバー機の音楽フォルダにある音声を Muj¡c@ のライブラリに登録して再生するまでを説明します。曲の置き場所をなぜ音楽フォルダにしたのかは [12 章](12-owning-your-storage.md) にあります。

## 1. 音声とカタログは別のもの

音声ファイルは、サーバー機の音楽フォルダ（`MUJICA_MUSIC_DIR`）に置いたままです。Muj¡c@ の SQLite に保存するのは、音楽フォルダからの相対パスと、ファイルから読んだタグ・音声特性です。ライブラリの登録解除は DB の行を消すだけで、音楽フォルダのファイルは消しません。

```text
音楽フォルダ: 音声ファイル本体
Muj¡c@ DB: 相対パス + title / artist / album などのタグ + duration / codec など
```

このため、Muj¡c@ の DB を消しても音声は残ります。一方、音楽フォルダの中でファイルを移動・改名すると、保存済みのパス参照では見つからなくなります。自動で追跡する機能はまだありません（見つからない曲は「参照切れ」として記録し、移動先を指定して付け替えられます）。

## 2. 登録の流れ

1. Desktop が `GET /api/v1/source/files` で音楽フォルダの中を一覧し、ユーザーにファイルを選ばせる。
2. Desktop が `POST /api/v1/library/tracks` に、音楽フォルダからの相対パスを送る。
3. Muj¡c@ backend が、音楽フォルダのファイルを直接読む（一時ファイルへのコピーはしない）。
4. ファイルを読みながら内容の指紋（SHA-256。`content_hash`）を計算し、Lofty でタグを解析する。
5. title や artist などのタグ、相対パス、内容の指紋を SQLite に登録する。

タグが空のファイル名を曲名として代用することはしません。タグが欠けていれば、その項目は `null` で返します。同じパスを再登録すると既存のカタログ情報を更新します。

## 3. SQLite カタログ

スキーマは `server/src/database.rs` にあります。`tracks` の主な列は次の通りです。

| 列 | 意味 |
|---|---|
| `id` | Muj¡c@ 内の曲 ID |
| `source_path` | 音楽フォルダからの相対パス。一意 |
| `title`, `artist`, `album_artist`, `album`, `genre` | 音声ファイルのタグ |
| `year`, `track_number`, `disc_number` | タグ内の数値情報 |
| `duration_ms`, `format`, `bitrate_kbps`, `sample_rate_hz`, `channels` | 音声ファイルの特性 |
| `file_size` | 登録時に読んだファイルサイズ |
| `content_hash` | ファイル全体の SHA-256。音源が変わったかの目印 |
| `added_at`, `updated_at` | カタログへの登録・更新日時 |

DB の版は SQLite の `user_version` で管理します。曲、プレイリスト、再生履歴、取り込みジョブと再開用の対象一覧、曲の解析結果を保存します。古いサーバーは、新しい版の DB を開けません（更新の前に DB のバックアップを取ります）。

## 4. API

| 操作 | API | 効果 |
|---|---|---|
| 疎通確認 | `GET /api/v1/health` | サービス名とバージョンを返す |
| 曲一覧 | `GET /api/v1/library/tracks?q=&limit=&offset=` | 検索・ページングしたカタログを返す |
| 1曲取得 | `GET /api/v1/library/tracks/{id}` | カタログの1行を返す |
| 登録・更新 | `POST /api/v1/library/tracks` | パスを受けて音楽フォルダのファイルからタグを読み直す |
| 一括登録 | `POST /api/v1/library/tracks/import-batch` | 最大 100 パスを順に処理し、曲単位の結果を返す |
| フォルダ登録 | `POST /api/v1/import-jobs` | フォルダ以下を非同期で取り込み、ジョブ ID から進捗を確認する |
| 再スキャン | `POST /api/v1/library/tracks/{id}/rescan` | 登録済みパスのタグと特性を読み直す |
| 再リンク | `POST /api/v1/library/tracks/{id}/relink` | 指定した移動先を読み、曲 ID を保って参照先を更新する |
| 移動先候補 | `GET /api/v1/library/tracks/{id}/relink-candidates` | 同名ファイルを検索し、サイズと登録状態を確認する |
| 再生 | `GET /api/v1/library/tracks/{id}/audio` | 音楽フォルダの音声を、`Range` に応えて返す |
| ジャケット | `GET /api/v1/library/tracks/{id}/cover` | カタログに保存された JPEG または PNG を返す |
| 登録解除 | `DELETE /api/v1/library/tracks/{id}` | カタログの行だけを削除する |

登録解除の handler は `database::delete` のみを呼ぶため、音楽フォルダのファイルを消しません。

## 5. タグ形式と限界

タグ解析には [Lofty](https://docs.rs/lofty/latest/lofty/) を使います。初期実装では ID3、Vorbis Comments、MP4/MP4 のメタデータ、RIFF INFO などから一般的な曲情報を読みます。読み取ったフィールドは title、artist、album artist、album、genre、year、track number、disc number です。

登録と再スキャンでは、埋め込みの JPEG または PNG から5 MiB 以下の表紙を優先して1枚保存します。

## 6. 再生とシーク

音声 API は、ファイルを少しずつ読んで返します。ファイルの大きさ（`Content-Length`）と、途中からの読み込み（`Range`）に応えます。iPhone は `Range` に応えない音声を再生できないので、これは必須です。

- ファイルは自分で開いて位置を動かせる（`seek`）ので、後ろへシークしても、先頭から読み飛ばさない。
- `ETag` は、ファイルの大きさと更新日時から作る。ファイルが書き換わると変わる。
- `If-Range` が今の `ETag` と合わないとき（再生の途中でファイルが書き換わったとき）は、`Range` を無視して全体を返す。古い部分と新しい部分を混ぜて返さないため。

タグ解析でも、ファイルを直接読みます。以前は、遠くの置き場所から取るために、一時ファイルへ完全に書く必要がありました。

## 7. 設定とネットワーク

| 環境変数 | 既定値 | 役割 |
|---|---|---|
| `MUJICA_BIND` | `127.0.0.1:3920` | API の待受アドレス |
| `MUJICA_DATABASE_PATH` | `./data/mujica.sqlite3` | カタログ DB の保存先 |
| `MUJICA_MUSIC_DIR` | `./music` | backend が直接読み書きする、音楽が入っているフォルダ |

別端末から使うときは Linux ホストの Tailscale IP に bind し、tailnet 内に限定します。独自ユーザー認証はまだありません。Docker 利用時は DB 用 `/data` volume を永続化し、音楽フォルダを `/music` にマウントし、ホスト側のポート公開先を Tailscale IP に限定してください。配り方は [13 章](13-distributing-the-server.md) にあります。

## 8. まだ実装していないこと

- 音楽フォルダの中で改名されたファイルの自動検出。同名ファイルの候補検索と、選択したパスへの再リンクは利用できます。
- ファイルの変更の自動検出（更新日時と大きさを見張る）。今は、再スキャンを手動で行います。
- 複数の音楽フォルダの登録。
- ユーザー認証。再生履歴はクライアントが再生開始時に API へ通知する必要があります。
