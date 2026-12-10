# Muj¡c@ backend

Linux 上で動かす Rust API と SQLite カタログの配置先。

実装済み endpoint・JSON・DB スキーマ・エラーの詳細は [`docs/backend.md`](../docs/backend.md) を参照。

カタログは音楽フォルダ（サーバー機のフォルダ）内の音声ファイルへの参照と、音声ファイルから読み取ったタグ情報を保存する。音声データ自体は保存しない。ライブラリからの登録解除で音楽フォルダのファイルを削除してはならない。

起動:

```bash
MUJICA_BIND=100.x.y.z:3920 \
MUJICA_MUSIC_DIR=/path/to/music \
cargo run --manifest-path server/Cargo.toml
```

`MUJICA_BIND` には Linux ホスト自身の Tailscale IP を指定する。`MUJICA_MUSIC_DIR` には、音楽が入っているサーバー機のフォルダを指定する（Qi Drive の保存先フォルダを、そのまま指定できる。曲の登録は、フォルダからの相対パスで覚えているので、カタログはそのまま使える）。

Docker を使わずに `cargo run` で動かすとき（開発用）は、ダウンロード品質の変換にホストの ffmpeg を使う。無くても動き、そのときは「標準」「省容量」を頼まれても元の音質を返す。常設は下の Docker で行う（ffmpeg も入っている）。

## 設定

| 環境変数 | 既定値 | 用途 |
|---|---|---|
| `MUJICA_BIND` | `127.0.0.1:3920` | API の bind アドレス。別端末から使う場合は Linux ホストの Tailscale IP を指定する |
| `MUJICA_DATABASE_PATH` | `./data/mujica.sqlite3` | 共有カタログ DB |
| `MUJICA_MUSIC_DIR` | `./music` | 音楽が入っているフォルダ。サーバーが直接読み書きする。起動時に、フォルダが無い・開けない場合は、理由を出して終了する。以前の `QI_DRIVE_URL` は使われない |
| `MUJICA_BACKUP` | （既定は行う） | `off` / `0` / `false` で、サーバーのバックアップ（プレイリスト・お気に入り・スター・再生の記録・履歴）を、毎日自動で残すのをやめる。DB と同じ場所の `backups/` に置く |
| `MUJICA_BACKUP_KEEP` | `7` | 自動で残すバックアップの数 |
| `MUJICA_WATCH` | （既定は行う） | `off` / `0` / `false` で、音楽フォルダのファイルの変更を、5 分おきに見張って自動で読み直すのをやめる（手動の再スキャンだけにする） |
| `MUJICA_ANALYZE` | （既定は行う） | `off` / `0` / `false` で、曲の解析を裏で前もって行うのをやめる（解析は端末が行う） |
| `MUJICA_FFMPEG` | `ffmpeg` | ダウンロード品質（`?quality=`）の変換に使う ffmpeg。Docker イメージには入っている。無いときは元の音質を返す |

### サーバー機を再起動しても動くようにする

サーバー機の起動直後は、Tailscale の IP がまだ無く、コンテナがポートを開けずに止まることがあります。`server/start-after-tailscale.sh` は、IP ができるのを待ってから（最長 5 分）起動し直します。`crontab -e` に次の行を足します。

```
@reboot /home/<ユーザー>/apps/mujica-gr-deploy/server/start-after-tailscale.sh >> /home/<ユーザー>/start-after-tailscale.log 2>&1
```

## API（初期実装）

- `GET /api/v1/health` — サービス確認
- `GET /api/v1/source/files?path=` — 音楽フォルダの中のフォルダ一覧
- `GET /api/v1/library/tracks?q=&limit=&offset=` — 登録曲一覧、部分一致検索、ページング（limit 既定 100、上限 500）
- `GET /api/v1/library/tracks/{id}` — 曲情報
- `POST /api/v1/library/tracks` — `{"path":"Music/track.flac"}` で音楽フォルダのファイルからタグを読み、参照を登録（同じパスなら情報を更新）
- `POST /api/v1/library/tracks/import-batch` — 最大 100 個の相対パスをまとめて登録。曲ごとに成否を返す
- `POST /api/v1/import-jobs` / `GET /api/v1/import-jobs/{id}` — フォルダを再帰的に取り込み、進捗を取得
- `POST /api/v1/import-jobs/{id}/cancel` / `POST /api/v1/import-jobs/{id}/resume` — 取り込みの取り消し・再開
- `POST /api/v1/import-jobs/{id}/retry-failures` — 失敗した取り込みの再試行
- `POST /api/v1/library/tracks/{id}/rescan` — 音楽フォルダのファイルからタグと音声特性を読み直す
- `POST /api/v1/library/tracks/{id}/relink` — 移動先のパスを指定して参照先を更新する
- `GET /api/v1/library/tracks/{id}/relink-candidates` — 音楽フォルダから同名ファイルを検索する
- `GET /api/v1/library/tracks/{id}/audio` — 音楽フォルダのファイルを返す（`Range` に応える）。`?quality=` で小さくした音声
- `GET /api/v1/library/tracks/{id}/cover` — 登録または再スキャンで取得した埋め込みジャケット（`?size=160|480|960` で縮小版）
- `GET` / `PUT /api/v1/library/tracks/{id}/analysis?v=` — 曲の解析結果（光の演出と曲のつなぎに使う）。サーバーが裏で全曲を前もって解析して置く（ffmpeg が必要。`MUJICA_ANALYZE=off` で止められる）
- `DELETE /api/v1/library/tracks/{id}` — カタログ登録だけを解除。音楽フォルダのファイルは削除しない
- `/api/v1/playlists` — プレイリストと曲順の管理
- `GET /api/v1/history` / `POST /api/v1/history` — 再生履歴の取得と記録

音声ファイルは、音楽フォルダのものをそのまま読む（一時ファイルへのコピーはしない）。カタログや永続データ領域に音声本体は保存しない。曲のアップロードだけは、音楽フォルダに書き込む（同じ名前があれば番号を付けて保存し、既存のファイルは上書きしない）。

現在の API は個人用 tailnet 内での利用を前提とし、ユーザー認証は実装していない。`MUJICA_BIND` は必要なインターフェースに限定して設定する。

## Docker

配り方と設定の方針（ネイティブ配布を主、Docker を補助とする形、設定ファイルでの設定、更新とバックアップ）は [サーバーの配り方と設定の方針](../docs/server-distribution.md) にまとめてある（目指す形の案）。以下は、現在の置き方。

Linux ホストに常設する場合は、Muj¡c@ 用の Compose プロジェクトを起動する。リポジトリ直下で `MUJICA_TAILSCALE_IP` にホストの Tailscale IPv4、`MUJICA_MUSIC_DIR` に音楽が入っているサーバー機のフォルダを指定する。曲がその下の 1 つのフォルダにまとまっているときは、`MUJICA_UPLOAD_DIR` にそのフォルダ名を指定する（アップロードした曲の置き場所になる）。

```bash
MUJICA_TAILSCALE_IP=100.x.y.z \
MUJICA_MUSIC_DIR=/path/to/music \
docker compose -p mujica -f server/compose.yaml up -d --build
```

ダウンロード品質（標準・省容量）の変換に使う ffmpeg は、イメージの中に自動で入る（`server/Dockerfile`）。ホストに追加で入れるものは無い。

起動後、Mac から `http://100.x.y.z:3920` をアプリの接続設定に入力する。「接続テスト」で Muj¡c@ の応答を確認できる。Compose は専用の `mujica_catalog` ボリュームにカタログを保存し、音楽フォルダはコンテナの `/music` にマウントする。コンテナの中のサーバーは一般ユーザー（UID 10001）で動くので、そのユーザーが音楽フォルダを読めないと、曲が見つからない。アップロードを使うときは書き込みも必要なので、`MUJICA_MUSIC_GID` に音楽フォルダのグループの番号（`stat -c %g /path/to/music` で分かる）を指定し、フォルダにグループの書き込み権限を付ける。

配置先の例は `~/mujica-gr-deploy`。状態は、そのディレクトリで `docker compose --env-file connection.env -p mujica -f server/compose.yaml ps` を実行して確認する。

単体で起動する場合:

```bash
docker build -f server/Dockerfile -t mujica-server .
docker run --rm \
  -e MUJICA_DATABASE_PATH=/data/mujica.sqlite3 \
  -v mujica-data:/data \
  -v /path/to/music:/music \
  -p <tailscale-ip>:3920:3920 \
  mujica-server
```

コンテナ内では `MUJICA_BIND=0.0.0.0:3920` で待ち受ける。ホスト側のポート公開先は Tailscale IP に限定する。
