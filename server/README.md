# Muj¡c@ backend

Linux 上で動かす Rust API と SQLite カタログの配置先。

実装済み endpoint・JSON・DB スキーマ・エラーの詳細は [`docs/backend.md`](../docs/backend.md) を参照。

カタログは Qi Drive 内の音声ファイルへの参照と、音声ファイルから読み取ったタグ情報を保存する。音声データ自体は保存しない。ライブラリからの登録解除で Qi Drive のファイルを削除してはならない。

起動:

```bash
MUJICA_BIND=100.x.y.z:3920 \
QI_DRIVE_URL=http://100.x.y.z:9191 \
cargo run --manifest-path server/Cargo.toml
```

`MUJICA_BIND` には Linux ホスト自身の Tailscale IP を指定する。`QI_DRIVE_URL` にはバックエンドから到達できる Qi Drive Server の URL を指定する。

Docker を使わずに `cargo run` で動かすとき（開発用）は、ダウンロード品質の変換にホストの ffmpeg を使う。無くても動き、そのときは「標準」「省容量」を頼まれても元の音質を返す。常設は下の Docker で行う（ffmpeg も入っている）。

## 設定

| 環境変数 | 既定値 | 用途 |
|---|---|---|
| `MUJICA_BIND` | `127.0.0.1:3920` | API の bind アドレス。別端末から使う場合は Linux ホストの Tailscale IP を指定する |
| `MUJICA_DATABASE_PATH` | `./data/mujica.sqlite3` | 共有カタログ DB |
| `QI_DRIVE_URL` | `http://127.0.0.1:9191` | Qi Drive Server のベース URL |
| `MUJICA_ANALYZE` | （既定は行う） | `off` / `0` / `false` で、曲の解析を裏で前もって行うのをやめる（解析は端末が行う） |
| `MUJICA_FFMPEG` | `ffmpeg` | ダウンロード品質（`?quality=`）の変換に使う ffmpeg。Docker イメージには入っている。無いときは元の音質を返す |

### サーバー機を再起動しても動くようにする

サーバー機の起動直後は、Tailscale の IP がまだ無く、コンテナがポートを開けずに止まることがあります。`server/start-after-tailscale.sh` は、IP ができるのを待ってから（最長 5 分）起動し直します。`crontab -e` に次の行を足します。

```
@reboot /home/<ユーザー>/apps/mujica-gr-deploy/server/start-after-tailscale.sh >> /home/<ユーザー>/start-after-tailscale.log 2>&1
```

## API（初期実装）

- `GET /api/v1/health` — サービス確認
- `GET /api/v1/source/files?path=` — Qi Drive のフォルダ一覧
- `GET /api/v1/library/tracks?q=&limit=&offset=` — 登録曲一覧、部分一致検索、ページング（limit 既定 100、上限 500）
- `GET /api/v1/library/tracks/{id}` — 曲情報
- `POST /api/v1/library/tracks` — `{"path":"Music/track.flac"}` で Qi Drive からタグを読み、参照を登録（同じパスなら情報を更新）
- `POST /api/v1/library/tracks/import-batch` — 最大 100 個の相対パスをまとめて登録。曲ごとに成否を返す
- `POST /api/v1/import-jobs` / `GET /api/v1/import-jobs/{id}` — フォルダを再帰的に取り込み、進捗を取得
- `POST /api/v1/import-jobs/{id}/cancel` / `POST /api/v1/import-jobs/{id}/resume` — 取り込みの取り消し・再開
- `POST /api/v1/import-jobs/{id}/retry-failures` — 失敗した取り込みの再試行
- `POST /api/v1/library/tracks/{id}/rescan` — Qi Drive からタグと音声特性を読み直す
- `POST /api/v1/library/tracks/{id}/relink` — 移動先のパスを指定して参照先を更新する
- `GET /api/v1/library/tracks/{id}/relink-candidates` — Qi Drive から同名ファイルを検索する
- `GET /api/v1/library/tracks/{id}/audio` — Qi Drive の音声を中継。上流が Range を無視する場合は単一範囲を切り出す
- `GET /api/v1/library/tracks/{id}/cover` — 登録または再スキャンで取得した埋め込みジャケット（`?size=160|480|960` で縮小版）
- `GET` / `PUT /api/v1/library/tracks/{id}/analysis?v=` — 曲の解析結果（光の演出と曲のつなぎに使う）。サーバーが裏で全曲を前もって解析して置く（ffmpeg が必要。`MUJICA_ANALYZE=off` で止められる）
- `DELETE /api/v1/library/tracks/{id}` — カタログ登録だけを解除。Qi Drive の削除 API は呼ばない
- `/api/v1/playlists` — プレイリストと曲順の管理
- `GET /api/v1/history` / `POST /api/v1/history` — 再生履歴の取得と記録

登録時のタグ解析に限り、Qi Drive から音声データを OS の一時領域へストリーミングし、解析後に一時ファイルを破棄する。カタログや永続データ領域に音声本体は保存しない。

現在の API は個人用 tailnet 内での利用を前提とし、ユーザー認証は実装していない。`MUJICA_BIND` は必要なインターフェースに限定して設定する。

## Docker

Linux ホストに常設する場合は、Muj¡c@ 用の Compose プロジェクトを起動する。リポジトリ直下で `MUJICA_TAILSCALE_IP` にホストの Tailscale IPv4、`QI_DRIVE_URL` にコンテナから到達できる Qi Drive の URL を指定する。

```bash
MUJICA_TAILSCALE_IP=100.x.y.z \
QI_DRIVE_URL=http://100.x.y.z:9191 \
docker compose -p mujica -f server/compose.yaml up -d --build
```

ダウンロード品質（標準・省容量）の変換に使う ffmpeg は、イメージの中に自動で入る（`server/Dockerfile`）。ホストに追加で入れるものは無い。

起動後、Mac から `http://100.x.y.z:3920` をアプリの接続設定に入力する。「接続テスト」で Muj¡c@ と Qi Drive の応答を確認できる。Compose は専用の `mujica_catalog` ボリュームにカタログを保存する。Qi Drive の音声フォルダはマウントしない。

配置先の例は `~/mujica-gr-deploy`。状態は、そのディレクトリで `docker compose --env-file connection.env -p mujica -f server/compose.yaml ps` を実行して確認する。

単体で起動する場合:

```bash
docker build -f server/Dockerfile -t mujica-server .
docker run --rm \
  -e MUJICA_DATABASE_PATH=/data/mujica.sqlite3 \
  -e QI_DRIVE_URL=http://<qi-drive-host>:9191 \
  -v mujica-data:/data \
  -p <tailscale-ip>:3920:3920 \
  mujica-server
```

コンテナ内では `MUJICA_BIND=0.0.0.0:3920` で待ち受ける。ホスト側のポート公開先は Tailscale IP に限定する。
