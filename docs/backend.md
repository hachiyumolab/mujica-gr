# Backend 実装リファレンス

この文書は `server/` に**現在実装されている範囲**を記録する。製品全体の要求は [`requirements.md`](requirements.md)、全体構成と今後の設計は [`architecture.md`](architecture.md)、処理の学習用解説は [`textbook/01-backend-library.md`](textbook/01-backend-library.md) を参照。

## 1. 実装の範囲

Backend は Rust + Axum の HTTP API で、Linux 上で動かす。SQLite は共有曲カタログを保存する。音声ファイル自体は、サーバー機の音楽フォルダ（`MUJICA_MUSIC_DIR`）に残す。

今の Backend ができること:

- 音楽フォルダの相対パスから音声ファイルを直接読み、埋め込みタグと音声特性を読む。
- 読み取ったタグ、音楽フォルダ内の相対パス、音声特性を SQLite に登録・更新する。
- 登録曲の一覧・検索・ページングと個別情報を返す。
- 登録済み曲のタグを読み直す。
- 複数曲をまとめて取り込み、曲ごとの成功・失敗を返す。
- フォルダを再帰的に取り込むジョブを起動し、進捗と失敗を確認する。
- 音楽フォルダの音声を HTTP ストリームでクライアントへ返す（`Range` に応える）。
- 再生と再スキャンでファイルが無いことを検出し、参照切れを記録する。
- 移動先を指定して曲 ID を保ちながら参照先を更新する。
- 埋め込みジャケットをカタログに保存し、画像 API で配信する。
- 曲をライブラリから外す。音楽フォルダのファイルは削除しない。
- 取り込みのとき、ファイルの内容の SHA-256 を計算して保存する（`content_hash`）。
- ジャケットの指紋（`cover_hash`）：保存したジャケット画像の SHA-256 の先頭 16 文字。同じ絵の曲は同じ値になり、アルバムにジャケットが何種類あるかを見分けるのに使う。ジャケットが無い曲は `null`。`GET /api/v1/library/tracks/by-hash?hash=` で、同じ内容の曲を探せる（端末とサーバーの同じ曲の突き合わせ用）。
- 端末の音声を受け取って音楽フォルダに保存し（無いフォルダは作る）、登録する（`PUT /api/v1/library/upload`）。`folder` が空なら「アルバムアーティスト／アルバム」（同じアルバムの曲があるフォルダを優先。タグが無ければ「不明なアーティスト／不明なアルバム」）に置く。音声として読めなければ、何も書かずに断る。同じ内容（ハッシュ）の曲が既にあれば、保存せずその曲を 200 で返す。
- 同期の一覧：`GET /api/v1/sync/manifest` で、曲（ID・保存先・内容のハッシュ・タグ・更新日時）とプレイリスト（並び順どおりの曲 ID）をまとめて返す。端末はこれを比べて、同じ曲を見分ける。
  ページ単位で返す（`?after=<曲ID>&limit=<1〜1000、既定 500>`）。応答の `next_after` が無くなるまで続けて読む。プレイリストは最初のページだけに入る。
- メンテナンス：ハッシュがまだ無い曲を、読み直してハッシュを付ける（`POST /api/v1/library/maintenance/hashes?limit=`、1〜200、既定 50）。応答は処理・更新・失敗の件数。残りがあれば、もう一度呼ぶ。

自動再リンクは未実装。

## 2. ディレクトリ

| ファイル | 内容 |
|---|---|
| `server/src/main.rs` | 環境設定、DB 初期化、HTTP サーバー起動 |
| `server/src/config.rs` | 環境変数と既定値 |
| `server/src/watch.rs` | 音楽フォルダのファイルの変更の見張り（大きさと更新日時を見て、変わった曲を読み直す） |
| `server/src/api.rs` | HTTP route、音楽フォルダのファイルの返却、API エラー変換 |
| `server/src/database.rs` | SQLite 初期化、曲の取得・Upsert・削除 |
| `server/src/metadata.rs` | Lofty によるタグと音声特性の抽出 |
| `server/src/models.rs` | JSON 入力・応答型 |
| `server/src/error.rs` | `{error:{code,message}}` 形式のエラー応答 |
| `server/Cargo.toml` | Backend の Rust 依存関係 |
| `server/Dockerfile` | Linux コンテナのビルド定義 |

## 3. 設定と起動

| 環境変数 | 既定値 | 説明 |
|---|---|---|
| `MUJICA_BIND` | `127.0.0.1:3920` | HTTP の待受アドレス |
| `MUJICA_ANALYZE` | （既定は行う） | `off` で、曲の解析を裏で前もって行うのをやめる（解析は端末が行う） |
| `MUJICA_WATCH` | （既定は行う） | `off` で、音楽フォルダのファイルの変更を見張って、自動で読み直すのをやめる（手動の再スキャンだけにする） |
| `MUJICA_BACKUP` | （既定は行う） | `off` で、サーバーのバックアップを、毎日自動で残すのをやめる（手動の書き出しは、そのまま使える） |
| `MUJICA_BACKUP_KEEP` | `7` | 自動で残すバックアップの数（世代数）。古いものから消える |
| `MUJICA_DATABASE_PATH` | `./data/mujica.sqlite3` | SQLite カタログの保存先 |
| `MUJICA_MUSIC_DIR` | `./music` | 音楽が入っているサーバー機のフォルダ（直接読み書きする）。無い・開けないときは、起動時に理由を出して終了する。以前の `QI_DRIVE_URL` は使われない（設定が残っていれば、起動時に知らせる） |
| `MUJICA_UPLOAD_DIR` | （空） | アップロードした曲を振り分ける先（音楽フォルダからの相対パス）。曲が下の 1 つのフォルダにまとまっているときに指定する |

ローカル開発時はリポジトリ直下で起動する。

```bash
cargo run --manifest-path server/Cargo.toml
```

別端末から接続する Linux ホストでは `MUJICA_BIND` を Tailscale IP に設定し、`MUJICA_MUSIC_DIR` に音楽が入っているフォルダを設定する。Docker の build / run 例は [`server/README.md`](../server/README.md) にある。

初期実装にユーザー認証はない。tailnet 内だけに公開する前提で、待受・ファイアウォール・Docker の port binding を制限する。

## 4. HTTP API

全 API の基点は `/api/v1`。

### `GET /api/v1/health`

稼働状態を返す。

```json
{
  "service": "mujica-server",
  "version": "0.1.0"
}
```

### `GET /api/v1/source/files?path={path}`

音楽フォルダの中のフォルダ一覧を返す。空のパス（または `/`）は音楽フォルダの直下。応答は `{"path":"...","entries":[{"name","kind":"file"|"folder","size","modified"}]}`（`modified` は UNIX 時刻のミリ秒）で、フォルダが先、同じ種類の中は名前順。

- 名前が `.` で始まる項目、音楽フォルダの外を指すシンボリックリンク、リンク切れは出さない。
- `..` や `\` を含むパスは 400 `invalid_source_path`。無いフォルダは 404 `source_file_unavailable`、ファイルを指すと 400 `not_a_folder`。

### プレイリスト

プレイリストは全クライアントで共有する。

| API | 操作 |
|---|---|
| `GET /api/v1/playlists` | 全プレイリストを配列で取得（並び順は `sort_order`、同じなら作った順） |
| `POST /api/v1/playlists` | `{"name":"お気に入り"}` で作成 |
| `PUT /api/v1/playlists/order` | `{"ids":["ID", "ID"]}` で、プレイリスト自体の並び順を変える（上から順）。一覧に無いものは今の順のまま最後に付く。存在しない ID や重なった ID は 400 で断り、並びは変えない。新しく作ったプレイリストは最後に入る |
| `GET /api/v1/playlists/{id}` | 1件を取得 |
| `PATCH /api/v1/playlists/{id}` | `{"name":"新しい名前"}` で名前変更 |
| `DELETE /api/v1/playlists/{id}` | プレイリストを削除 |
| `PUT /api/v1/playlists/{id}/tracks` | `{"track_ids":["曲ID", "曲ID"]}` で曲順全体を置き換える。曲順が変わるときは、変える前の曲順を古い版として残す |
| `GET /api/v1/playlists/{id}/versions` | 残っている古い版（名前・曲順・保存日時）を新しい順に返す。名前か曲順が変わったときだけ残し、最大 10 件 |

各プレイリストには `id`、`name`、`created_at`、`updated_at`、順序付きの `track_ids` が含まれる。同じ曲を複数回含められる。名前は前後の空白を除いて1〜200文字、曲は最大1万件。存在しない曲を含む更新は `400 track_not_found` を返し、変更を取り消す。プレイリストの削除は曲に影響しない。曲のライブラリ登録解除は各プレイリストからその曲の参照を取り除く。

### サーバーのバックアップ

サーバーに保存されている、プレイリスト（古い版を含む）・同期している記録（お気に入り・スター付き・過去の選曲・再生の記録）・再生履歴を、1 つの JSON ファイルに書き出し、あとから戻す（`server/src/backup.rs`）。曲のカタログ・音声・ジャケット・解析結果は入れない（音楽フォルダから作り直せる）。

| API | 操作 |
|---|---|
| `GET /api/v1/backup` | 今のサーバーのバックアップを、ファイルとして返す（`Content-Disposition: attachment`）。アプリが、端末（パソコンなど）に保存する。**ヘッダー `x-mujica-passphrase`**（パスフレーズを UTF-8 の base64 にしたもの）があれば、**暗号化して**返す（Argon2id + XChaCha20-Poly1305。ファイル名は `….encrypted.json`。返す前に、復号して元に戻ることを確かめる）。パスフレーズが 8 文字未満、または空なら 400 `passphrase_too_short`（平文では返さない）。URL に載せない理由は、教科書 14 章 |
| `POST /api/v1/backup/restore?dry_run=true\|false` | 本文に、書き出したファイルをそのまま送る。`dry_run=true` なら、何も書き込まず、戻したときの結果だけを返す。本文は 128 MiB まで。**`Content-Type: application/json` が必須**（それ以外は 415 `unsupported_media_type`。理由は教科書 14 章）。形式が違うと 400 `invalid_backup`、知らない版は 400 `unsupported_backup_version`、同期の記録の形が正しくないと 400 `invalid_record`（**書き込みを始める前に、すべて検査する**）。**暗号化されたバックアップ**（先頭が `{"format":"mujica-server-encrypted"`）には、同じヘッダー `x-mujica-passphrase` が要る。無ければ 400 `passphrase_required`、違う（またはファイルが壊れている）と 400 `wrong_passphrase`（この 2 つは、区別できない作り）。どちらも、何も書き込まず、復元前の控えも作らない |
| `GET /api/v1/backup/files` | サーバー機に、毎日自動で残してあるバックアップの一覧（`name`、`size_bytes`。新しいものから） |
| `GET /api/v1/backup/files/{name}` | そのバックアップを返す。名前は `mujica-backup-…json` の形のものだけ受け付ける（それ以外は 400 `invalid_backup_name`、無ければ 404） |

**形式**（`format` は `mujica-server`、`version` は 1）：`created_at_ms`、`tracks`（曲の参照の表。**使われている曲だけが、1 度ずつ**入る）、`playlists`（上から順に並べた順番。各項目は `name`・`created_at`・`updated_at`・`tracks`・`versions`。`tracks` は、表の番号を曲順に並べたもの）、`history`（`track` は表の番号・`played_at`）、`listening`（同期の記録をそのまま）。曲の情報を、履歴の 1 件ごとに書かないので、履歴が増えても、ファイルは大きくなりにくい（履歴 1 件が数十バイト）。範囲外の番号は 400 `invalid_backup`。

**曲の参照**：曲は、サーバーが付けた ID ではなく、`content_hash`（ファイル全体の SHA-256）・`path`（音楽フォルダからの相対パス）・`title`・`artist`・`album`・`duration_ms` で書く。曲の ID は、取り込みのたびに付くので、DB を作り直すと変わる。

**曲を探す（復元のとき）**：今のカタログから、次の順に探して、新しい ID につなぎ直す。

1. `content_hash` が同じ曲。同じ内容のファイルが複数あるときは、バックアップと同じ `path` の曲、なければファイルが残っている曲、なければ最初の曲を選ぶ。**パス（フォルダ構成）は問わない。**
2. 1 で見つからないとき（タグの書き換えなどで、ファイルの中身が変わった曲）は、曲名・アーティスト名・アルバム名が同じ（前後の空白と大文字小文字は無視）で、長さの違いが 1 秒以内の曲。
3. どれも無ければ、見つからなかった曲として結果に載せる（最大 200 曲。合計は `unmatched_total`）。

**復元のしかた**：足し合わせる。今あるデータは消さない。

- プレイリスト：同じ名前で同じ曲順のものが既にあれば、作らない。名前が同じで内容が違えば、「名前（復元）」「名前（復元 2）」… の名前で作る。見つからない曲は、飛ばして作る。古い版は、新しい 10 件を戻す。並び順は、バックアップの順。
- **前回の続き**：名前と、作成・更新の日時がバックアップと同じで、その後だれも変えていないプレイリスト（前回の復元で作ったもの）が、今回、見つかった曲を加えた曲順の「一部」になっているときは、別の名前で作らず、足りなかった曲を補う（`playlists_completed`）。見つからない曲があるまま戻し、あとから曲を取り込んで、もう一度戻す使い方のため。利用者が戻したあとに変えたもの（更新日時が違うもの）は、書き換えず、別の名前で作る。
- 再生履歴：同じ曲・同じ時刻の記録は、**件数で数える**。既にある件数（前に戻した分や、元からある分）までは足さず、それより多い分だけを足す。何度戻しても増えず、同じ時刻の記録が複数あっても、件数どおりに戻る。
- 同期の記録：ふだんの同期と同じ「新しい操作が勝つ」やり方で足し合わせる（キーは端末が決めたもので、内容の指紋を使う）。
- **何度戻しても、結果は変わらない**（同じプレイリストが重ならない）。
- **復元の前の控え**：書き込む復元（`dry_run` でないもの）の前に、今の状態を `backups/mujica-backup-before-restore-<日時>.json` に残す（結果の `safety_copy` に、ファイル名が入る）。復元は、同期の記録を、新しい値で書き換えることがあるため。残すものが何も無い（空の）サーバーでは、残さない。残せなければ、復元しない。**3 件まで**残し、毎日のバックアップの世代には数えない。
- 結果（`Report`）：`playlists_created`・`playlists_skipped`・`playlists_renamed`・`playlists_completed`・`safety_copy`・`playlist_tracks_missing`・`history_added`・`history_skipped`・`history_unmatched`・`listening_records`・`matched_by_hash`・`matched_by_info`・`unmatched_total`・`unmatched`。

**自動バックアップ**：サーバーは、起動したときと 1 時間ごとに確かめ、**その日（UTC）のバックアップがまだなければ**、DB と同じ場所の `backups/mujica-backup-<日付>-<時刻>.json` に書き出す。書き終わってから名前を付けるので、書きかけのファイルは残らない。名前を付ける前に、ディスクまで書き切り（fsync）、読み戻して戻せる中身か確かめる（確かめられなければ、控えとして残さずに、エラーにする）。書き出しは、1 つの読み取りトランザクションの中で行うので、途中でプレイリストなどが書き換えられても、つじつまの合った 1 つの時点が書き出される。残すのは `MUJICA_BACKUP_KEEP` 世代（既定 7）で、古いものから消す（`mujica-backup-…json` の形のファイルだけ。ほかのファイルには触れない）。**中身が空のバックアップは作らない**（DB が空になったときに、良い控えが押し出されるのを防ぐ）。

**復元の訓練**：毎日のバックアップを書いたあとに、それを今のカタログに戻したらどうなるかを、ドライランで試す（何も書き込まない）。今のカタログの曲だけから作ったものなので、ふつうは、すべての曲が見つかり、プレイリストは同じ内容になる。**見つからない曲や、同じ内容にならないプレイリストがあれば、サーバーのログに「バックアップの確認：…」と出す**（書き出し自体は、残す）。

注意：この「自動バックアップ」は、サーバー機のディスクにあるので、**ディスクごと壊れたら、一緒に失われる**。`GET /api/v1/backup` で、パソコンなどに書き出したファイルが、本当の備えになる。

### 再生履歴

クライアントは再生開始時に `POST /api/v1/history` へ `{"track_id":"曲ID"}` を送信する。成功時は 201 と `id`、`track_id`、UTC の `played_at` を返す。API は音声取得だけでは再生開始を判断できないため、履歴はクライアントからの送信で記録する。存在しない曲は 404。

`GET /api/v1/history?limit=100&before_id=123` は新しい順の配列を返す。limit は既定100、1〜500に調整される。次のページでは最後の `id` を `before_id` に指定する。曲のライブラリ登録解除時に、その曲の履歴も削除する。

### `GET /api/v1/library/tracks?q={text}&limit={n}&offset={n}`

曲一覧を検索・ページングして返す。`q` は省略可。`limit` の既定値は 100、1〜500 の範囲に調整される。`offset` の既定値は 0、上限は 1,000,000。空の検索語は検索なしとして扱う。検索対象は title、artist、album artist、album、音楽フォルダの相対パスで部分一致する。SQLite の `lower()` によるため大文字・小文字を畳むのは ASCII 範囲。

```json
{
  "items": [
    {
      "id": "UUID",
      "source_path": "Music/Album/01-song.flac",
      "title": "Song",
      "artist": "Artist",
      "album_artist": "Artist",
      "album": "Album",
      "genre": "Genre",
      "year": 2026,
      "track_number": 1,
      "disc_number": 1,
      "duration_ms": 210000,
      "format": "Flac",
      "bitrate_kbps": 900,
      "sample_rate_hz": 44100,
      "channels": 2,
      "file_size": 24000000,
      "added_at": "2026-11-20 00:00:00",
      "updated_at": "2026-11-20 00:00:00",
      "source_missing": false,
      "has_cover": true,
      "cover_hash": "3f9a1c0b7d2e4a65"
    }
  ],
  "total": 1,
  "limit": 100,
  "offset": 0
}
```

タグに存在しない値は `null`。ファイル名から曲名を作らない。

### `GET /api/v1/library/tracks/{id}`

1 曲の情報を `Track` 形式で返す。該当 ID がなければ 404。

### `POST /api/v1/library/tracks`

音楽フォルダからの相対パスを受け取り、その音声ファイルを読み、タグをカタログに登録または更新する。

Request:

```json
{
  "path": "Music/Album/01-song.flac"
}
```

成功時は 200 と `Track` を返す。同じ `source_path` がすでにあれば行を更新し、既存の `id` と `added_at` は保つ。`updated_at` と読み取ったタグ・音声情報を更新する。

相対パスでない値、絶対パス、バックスラッシュ、`.` / `..` の path component は受け付けない。

### `POST /api/v1/library/tracks/import-batch`

最大 100 個の音楽フォルダの相対パスを順番に取り込む。各曲は独立して処理し、失敗した曲があっても次の曲を続ける。空配列と 100 個超はリクエスト全体を 400 で拒否する。

Request:

```json
{
  "paths": ["Music/01.flac", "Music/02.mp3"]
}
```

Response は `items` の各要素に `path` と、成功時は `track`、失敗時は `error`（HTTP status、code、message）を返す。全体には成功件数 `imported` と失敗件数 `failed` を含む。個別項目の失敗があっても全体の HTTP status は 200。

### フォルダ取り込みジョブ

| API | 操作 |
|---|---|
| `POST /api/v1/import-jobs` | `{"path":"Music/Album"}` で開始。空文字または省略で音楽フォルダの直下 |
| `GET /api/v1/import-jobs` | 最新100件を取得 |
| `GET /api/v1/import-jobs/{id}` | 進捗と失敗を取得 |
| `POST /api/v1/import-jobs/{id}/cancel` | 実行中のジョブに停止を要求 |
| `POST /api/v1/import-jobs/{id}/resume` | 中断・取り消し・失敗したジョブを再開 |
| `POST /api/v1/import-jobs/{id}/retry-failures` | 記録済みの失敗項目を再試行 |

開始時に 202 とジョブを返す。同時に実行できるジョブは1件で、実行中に別のジョブを作ろうとすると 409 `import_job_active`。音楽フォルダの下位フォルダも直接たどって一覧し（シンボリックリンクのフォルダの中へは入らず、`skipped_links` に数える）、対応拡張子のファイルを順番に登録する。拡張子で候補を絞り、解析に失敗したファイルは失敗として記録する。既に登録済みのパスはタグを再読み込みする。

ジョブの `status` は `queued`、`running`、`cancelling`、`cancelled`、`completed`、`failed`、`interrupted`。 `total`、`processed`、`imported`、`failed`、`skipped_links` で件数を確認できる。ファイルごとの失敗があっても走査を終えれば `completed` になり、`failures` に最大100件を返す。残りがある場合は `failures_truncated` が真になる。フォルダの中の項目が上限（100 万）を超えた場合、またはフォルダを読めない場合は、ジョブ自体を `failed` にする。

ジョブと対象ファイル一覧、処理結果を SQLite に保存する。取り消し要求後は処理中の1曲を完了し `cancelled` に移る。再開は `interrupted`、`cancelled`、`failed` が対象で、保存済み一覧の未処理項目から続行する。処理済みの失敗は再実行せず、詳細を維持する。一覧取得前に中断した場合や旧バージョンのジョブでは、再開時に一覧を取得し直す。処理結果の保存直前にサーバーが停止した曲は再処理されることがある。再起動時の実行中ジョブは `interrupted`、取り消し処理中のジョブは `cancelled` になる。サーバーは同じ DB を使って1プロセスで起動する。

失敗分を再試行する場合は `retry-failures` を使う。失敗項目を未処理に戻し、以前の失敗詳細を消して同じジョブを再実行する。未処理の項目が残っていればそれも続行される。過去の対象一覧が保存されていない旧ジョブは再試行できないため、フォルダの再取り込みを行う。

### `POST /api/v1/library/tracks/{id}/rescan`

登録済み ID の `source_path` を使って音楽フォルダのファイルから読み直し、タグと音声情報（内容の指紋 `content_hash` を含む）を更新する。曲が登録されていない、またはファイルが無い場合はエラー。

### `POST /api/v1/library/tracks/{id}/relink`

`{"path":"Music/移動先.flac"}` のように移動先の音楽フォルダの相対パスを指定する。指定先のファイルを読んでタグを読み取った後、曲 ID と登録日時を保って参照先・タグ・ジャケットを更新する。別の曲がそのパスを使用している場合は 409 `source_path_in_use`、処理中に元の曲が削除または移動された場合は 409 `track_changed` を返し、カタログを変更しない。指定先の取得や解析が失敗した場合も元の参照を保つ。

### `GET /api/v1/library/tracks/{id}/relink-candidates`

音楽フォルダ以下から元の曲と同じファイル名（大文字・小文字も同じ）を検索し、異なる場所にある候補を返す。各 `items` 要素は `path`、`size`、登録時のファイルサイズと同じかを示す `size_matches`、他の曲として `already_registered` かを含む。`truncated` が真なら検索結果は上限（100 件）に達しており、候補が全部含まれるとは限らない。

ファイル名とサイズだけでは同一の曲と断定できない。候補を選び `relink` API で指定する。ファイル名自体を変更した場合は検索で見つからないため、移動先のパスを指定する。

再生または再スキャンで音楽フォルダにファイルが無いと、カタログ行を残して `source_missing` を `true` にする。読み取りの権限エラーなど、ファイルが無いとは限らない失敗では、この状態を変えない。同じパスの再生、再スキャン、再登録が成功すると `false` に戻る。移行直後の既存行は `false` で始まり、実際の確認は再生や再スキャン時に行う。

### `GET /api/v1/library/tracks/{id}/cover`

登録または再スキャン時に保存したジャケットを `image/jpeg` または `image/png` で返す。5 MiB 以下の画像から表紙を優先して1枚保存する。画像が保存されていれば曲情報の `has_cover` は `true`。未登録の曲や画像がない曲には 404 を返す。既存曲の画像を取得するには再スキャンする。

細い回線でも一覧が出るように、次の指定ができる。

| 指定 | 働き |
|---|---|
| `size=160\|480\|960` | 長い辺をその大きさにした JPEG を返す（元より大きくしない。小さくならなければ元の画像）。ほかの値は 400。無ければ元の画像 |
| `v=<cover_hash>` | 今の画像の指紋と合えば、`Cache-Control: private, max-age=31536000, immutable`（画像が変わると指紋＝URL が変わる）。無い・合わないときは `no-cache` で、`ETag` が同じなら 304 |

縮小は ffmpeg で行い、カタログの隣の `thumbs/` に置いて使い回す。縮小できないときは元の画像を `no-store` で返す。

曲の一覧などの JSON と、画面の HTML・JavaScript・CSS は、`Accept-Encoding: gzip` を付けて頼まれたら圧縮して返す（音声と画像は圧縮しない）。

### `GET` / `PUT /api/v1/library/tracks/{id}/analysis?v=<番号>`

曲の解析結果（音量・拍・帯域ごとの強さ・盛り上がりの位置）の置き場所。光の演出（D.P.G.K.モードの円形スペクトラムなど）と、曲のつなぎ（AutoMix）・音量補正が使う。

**サーバーが裏で全曲を前もって解析しておく。** 曲をまるごと読んで計算するので、細い回線の端末でやると時間がかかり、途中で切れると光が動かない。サーバーなら曲を手元のディスクから直接読めるので、1 回やれば全部の端末で使い回せる。端末は、小さな結果（4 分の曲で 100 KB 前後）だけを、曲を流すのと同時に受け取る。端末に保存した曲には、解析結果も一緒に端末へ置く（電波が無くても動く）。

- **裏の解析**（`server/src/analysis.rs` の `spawn_worker`。計算は `analyzer.rs`）：サーバーの起動時に始まり、まだ解析していない曲（結果が無い・曲の中身が変わった・解析のやり方の番号が変わった）を ID の順に 1 曲ずつ解析する。1 曲ごとに 0.5 秒休み、全部終わったら 10 分おきに新しい曲を探す。長すぎる曲（15 分より長い）・参照切れの曲・無音の曲は解析しない。解析できなかった曲は、6 時間あけてもう一度試す。
- ffmpeg で解析用の音（24 kHz・元のチャンネル数）に読み替えて計算する。ffmpeg が無いサーバーでは、裏の解析はせず、端末が解析して置く。`MUJICA_ANALYZE=off` でも止められる。
- 計算は画面側の `measureAudio`（`audioProfile.ts`・`beat.ts`・`spectrum.ts`）と同じ。同じ結果になることは、画面側で作った正解（`server/src/analyzer_golden.json`。`apps/desktop/scripts/dump-analysis-golden.ts` で作り直せる）との突き合わせで確かめている。**解析のやり方を変えたら、画面側とサーバーの両方を直し、`ANALYSIS_VERSION`（`profileStore.ts` と `analyzer.rs`）を上げ、正解を作り直す。**
- 解析がまだ追いついていない曲は、端末が曲を読んで解析し、`PUT` で置く（サーバーが置いたものと同じ形式）。電波が悪くて読めなかったときは、間をあけて読み直す。

API：

- サーバーは中身を解釈せず、JSON（4 MiB まで）を曲ごとに 1 つ持つ。JSON でないものは 400、登録されていない曲は 404。
- `v` は解析のやり方の番号。番号が違う結果は返さない。
- 曲の中身の指紋（`content_hash`。まだ無ければ曲 ID）が置いたときと変わっていたら、前の結果は返さない（404）。
- `GET` は `ETag` を付けて `Cache-Control: private, no-cache` で返し、`If-None-Match` が合えば 304。
- 端末は、元の音質から解析した結果だけを置く（小さくした音声では、音量の測り方が少し変わるため）。通信を節約する再生（`quality=standard|saver`）でも、置いてある結果は読める。

### `GET /api/v1/library/tracks/{id}/audio`

`quality` を付けると、小さくした音声を返す（端末へのダウンロード F25 と、再生の音質の設定。[仕様](download-spec.md)）。小さくした音声も `Range`（単一の範囲）に応える。

| `quality` | 返すもの |
|---|---|
| 無し・`original` | 元のファイル（下の中継） |
| `standard` | AAC 160kbps（`audio/mp4`） |
| `saver` | AAC 96kbps（`audio/mp4`） |
| それ以外 | 400 `invalid_quality` |

- 変換は ffmpeg で行う（`MUJICA_FFMPEG` で実行ファイルを変えられる。既定は `ffmpeg`）。タグとジャケットは引き継ぐ。
- 目標のビットレートが元の 8 割以上になる曲（元が 128kbps の曲を `standard` で頼んだ、など）は変換せず、元のファイルを返す。
- ffmpeg が無いとき・元のファイルを取れないとき・変換に失敗したときも、元のファイルを返す（端末の保存が失敗しないように）。
- 変換したファイルはカタログの隣の `transcode/` に置き、内容のハッシュとビットレートの名前で使い回す。合計 2 GiB を超えたら、最後に使った時刻が古いものから消す（起動したときにもそろえる）。同時に変換するのは 2 曲まで。
- どの応答にも、実際に返した品質を `X-Mujica-Quality`（`original`・`standard`・`saver`）で付ける。変換したファイルには `Range` を使わず、全体を `Content-Length` 付きで返す。

`quality` が無いときは、音楽フォルダのファイルを、そのまま返す（全量をメモリに載せず、少しずつ流す）。

- `Content-Type` は拡張子から決める（`mp3`・`flac`・`m4a`・`aac`・`wav`・`aiff`・`ogg`／`opus`・`ape`・`mpc`・`wv`。分からなければ `application/octet-stream`）。
- `Content-Length`、`Accept-Ranges: bytes`、`ETag`（ファイルの大きさと更新日時から作る。ファイルが書き換わると変わる）を付ける。
- `Range`（単一の範囲）には 206 と `Content-Range` で応える。有効な範囲指定がファイルの外なら 416。複数範囲は、全体を 200 で返す。
- `If-Range` が今の `ETag` と合わないとき（ファイルが書き換わっていたとき）は、`Range` を無視して全体を 200 で返す。
- ファイルが無ければ 404 `source_file_unavailable`（参照切れとして記録する）。フォルダを指していれば 400 `not_a_file`。

### `DELETE /api/v1/library/tracks/{id}`

SQLite のカタログ行だけを削除し、成功時 204 No Content を返す。音楽フォルダのファイルは削除しない。存在しない ID は 404。

## 5. 登録時の処理

`POST` と `rescan` は次の順で動く。

1. 音楽フォルダのファイルを開く（フォルダの外へ出るパスは断る）。
2. `spawn_blocking` 上で、ファイルを読みながら SHA-256（内容の指紋）を計算し、Lofty にファイル形式・タグ・音声特性を解析させる。
3. SQLite transaction 内で曲を Insert / Upsert し、内容の指紋を保存する。

音声は一時ファイルへコピーせず、音楽フォルダのファイルを直接読む。Muj¡c@ の永続データには入らない。

## 6. 読み取るタグ・音声情報

`server/src/metadata.rs` は Lofty の primary tag を優先し、なければ最初に見つかる tag を読む。

| JSON / DB field | 読み取り元 |
|---|---|
| `title` | embedded tag title |
| `artist` | embedded tag artist |
| `album_artist` | `AlbumArtist` item |
| `album` | embedded tag album |
| `genre` | embedded tag genre |
| `year` | embedded tag year |
| `track_number` | embedded tag track number |
| `disc_number` | embedded tag disc number |
| `duration_ms` | audio properties |
| `format` | Lofty file type |
| `bitrate_kbps` | overall bitrate |
| `sample_rate_hz` | sample rate |
| `channels` | channel count |
| `file_size` | 音声ファイルの byte size |

Lofty は AAC/ADTS、APE、AIFF、FLAC、MP3、MP4、MPC、Opus、Ogg Vorbis、Speex、WAV、WavPack 等を扱う。形式ごとに扱えるタグは異なる。コメントと歌詞は保存対象外。

## 7. SQLite スキーマと動作

`tracks` テーブルのスキーマは `server/src/database.rs` にある。`source_path` は unique で、音楽フォルダからの相対パス。音楽フォルダの場所（`MUJICA_MUSIC_DIR`）を変えても、中の構成が同じならカタログはそのまま使える。

起動時に WAL と foreign key enforcement を有効にし、`PRAGMA user_version` を確認する。

- version 0: `tracks` と一覧用 index を作成し、version 1 にする。
- version 1: 参照切れフラグとジャケット用の列を追加して version 2 にする。
- version 2: プレイリスト用のテーブルを追加して version 3 にする。
- version 3: 再生履歴のテーブルを追加して version 4 にする。
- version 4: フォルダ取り込みジョブと失敗記録を追加して version 5 にする。
- version 5: 取り込み対象の保存と取り消し状態を追加して version 6 にする。
- version 6: 対象項目ごとの失敗状態を復元して version 7 にする。
- version 7: 曲の内容ハッシュ用の列と index を追加して version 8 にする。
- version 8: プレイリストの古い版を残す `playlist_versions` を追加して version 9 にする。
- version 9: `playlists.sort_order`（プレイリストの並び順。今までの並びは作った順の番号で引き継ぐ）を追加して version 10 にする。
- version 10: `tracks.cover_hash`（ジャケットの指紋）を追加し、保存済みのジャケット画像から計算して埋めて version 11 にする（列を足すだけで、データは消さない。取り込み直しは要らない）。
- version 11: 作曲者の列（`composer`）を足して version 12 にする。
- version 12・13: 読み直し用の列などを足して version 14 にする（列を足すだけで、データは消さない）。
- version 14: 曲の解析結果の表（`track_analysis`）を足して version 15 にする。
- version 15: `tracks.source_modified_ms`（音楽フォルダのファイルの更新日時。変更の見張りに使う）を足して version 16 にする。列を足すだけで、データは消さない。
- version 16: ゲームの記録の表（`game_records`）を足して version 17 にする。
- version 17: ジャケット画像を `covers` 表に移し、同じ画像は 1 つだけ持つ（`tracks.cover_data` は無くなる）。version 18 にして、ファイルを小さくする（`VACUUM`）。
- version 18: そのまま起動する。
- 上記以外のバージョンでは起動を止める。

SQLite の書き込み・同期 API 呼び出しは Tokio runtime を止めないよう `spawn_blocking` で実行する。

## 8. エラー形式

```json
{
  "error": {
    "code": "invalid_source_path",
    "message": "音楽フォルダの相対パスを指定してください"
  }
}
```

| HTTP status | 主な code | 発生箇所 |
|---|---|---|
| 400 | `invalid_source_path` | import path が不正 |
| 409 | `source_path_in_use` / `track_changed` | 移動先が登録済み、または処理中に曲の参照が変更された |
| 400 | `query_too_long` / `offset_too_large` | 曲一覧の q または offset が上限超過 |
| 400 | `empty_import_batch` / `import_batch_too_large` | 一括取り込みの paths が空または 100 個超 |
| 404 | `not_found` | 曲 ID がカタログにない |
| 404 | `not_found` | ジャケットが保存されていない |
| 404 | `source_file_unavailable` | 音楽フォルダに対象のファイル・フォルダが無い |
| 416 | — | 音声のバイト範囲がファイルの外 |
| 422 | `unsupported_audio` | Lofty が形式を判定できない |
| 422 | `invalid_audio` | 音声ファイルを解析できない |
| 400 | `not_a_folder` / `not_a_file` | フォルダを指すべき所でファイルを、ファイルを指すべき所でフォルダを指した |
| 403 | `source_not_writable` | 音楽フォルダに書き込めない（アップロード。権限・読み取り専用） |
| 409 | `source_name_taken` | 同じ名前が多すぎて、番号を付けても保存名を決められない |
| 500 | `internal_error` | DB、一時ファイル、内部処理のエラー |

## 9. 依存関係

- Axum: HTTP routes と JSON API。
- Tokio: async runtime と blocking 処理の分離。
- Rusqlite: SQLite カタログ。
- Lofty: audio tags と audio properties の読み取り。
- Tempfile: タグ解析時だけ存在する一時ファイル。
- UUID: Muj¡c@ の曲 ID。

## 10. ファイルの変更の見張り

サーバーは、起動すると、5 分おきに、音楽フォルダのファイルの変更を見張る（`server/src/watch.rs`。`MUJICA_WATCH=off` で止められる）。中身を読むのではなく、**ファイルの大きさと更新日時だけ**を見るので、曲が 1 万件あっても軽い。変わった曲だけを、再スキャン（`POST .../rescan` と同じ処理）と同じやり方で読み直す。

| ファイルの状態 | 動き |
|---|---|
| 登録時と、大きさも更新日時も同じ | 何もしない |
| 大きさか更新日時が違う | 読み直す。曲の ID は変わらず、タグ・音声特性・内容の指紋・ジャケットが更新される。指紋が変わるので、曲の解析も、あとで自動でやり直される |
| 無くなった | 参照切れ（`source_missing`）として記録する。曲の行は残す |
| 無くなっていたファイルが戻った | 読み直して、参照切れを直す |
| 更新日時が 10 秒以内（コピーの途中かもしれない） | 次の回に回す |
| 読み直しに失敗した（音声として読めないなど） | 前の情報のまま残し、ファイルが変わるまで、同じ失敗を繰り返さない |

- 更新日時は、`tracks.source_modified_ms`（DB の版 16 で足した列）に、登録・読み直しのときに、**ファイルを読む前に測った値**を入れる。読んでいる間に書き換わっても、次の回で気づける。
- 版 15 以前の DB から移行した曲は、更新日時が空。最初の回に、**大きさが合っていれば、今のファイルを基準として記録するだけ**（読み直さない）。大きさが違えば、読み直す。
- **見つけられないもの：** 大きさも更新日時も変わらずに、中身だけが変わった場合。そのときは、手動の再スキャン（曲の情報の窓の「ファイルから情報を更新」）を使う。
- 音楽フォルダに**新しく足されたファイル**は、自動では登録しない（取り込みジョブか、アップロードで登録する）。
