# サーバーの建て方

自分で用意した Linux マシンで、Muj¡c@ のサーバーを動かす手順です。Docker Compose を使います。

現在は、ソースコードからイメージを作って動かします。インストール用のパッケージ（`.deb` など）はまだありません（[今後の配り方](server-distribution.md)）。

## 1. システム構成

```mermaid
flowchart LR
  subgraph host["Linux マシン"]
    folder[("音楽フォルダ")]
    subgraph container["コンテナ"]
      api["サーバー本体<br>ポート 3920"]
      ffmpeg["ffmpeg"]
    end
    volume[("カタログのボリューム")]
    folder -->|/music| api
    api -->|/data| volume
    api --- ffmpeg
  end
  device["パソコン・スマホ"] -->|VPN| api
```

| 用語 | 意味 |
|---|---|
| コンテナ | アプリを、必要な部品ごとまとめて動かす技術 |
| ボリューム | コンテナを作り直しても残る、データの保存場所 |
| カタログ | 曲の情報、プレイリスト、再生の記録を入れるデータベース |
| ffmpeg | 音声を変換するソフト。イメージに含まれます |

## 2. 用意するもの

- Linux マシン（Docker と Docker Compose が使えること）
- 音楽ファイルを入れたフォルダ
- VPN（このガイドでは Tailscale を使います）。サーバーと、聴く端末の両方につなぎます

> [!WARNING]
> サーバーにはログインの機能がありません。**インターネットに公開しないでください。** ポートは VPN のアドレスにだけ開きます。

## 3. 起動する

```bash
git clone https://github.com/hachiyumolab/mujica-player.git
cd mujica-player
```

設定を `connection.env` というファイルに書きます。

```bash
MUJICA_TAILSCALE_IP=100.x.y.z      # このマシンの VPN のアドレス（tailscale ip -4）
MUJICA_MUSIC_DIR=/path/to/music    # 音楽フォルダ
# MUJICA_MUSIC_GID=1000            # アップロードを使う場合（下の 4 を参照）
# MUJICA_UPLOAD_DIR=Music          # アップロード先を、音楽フォルダの中の 1 つに決める場合
```

起動します。初回はイメージを作るので、数分かかります。

```bash
docker compose --env-file connection.env -p mujica -f server/compose.yaml up -d --build
```

確認します。

```bash
curl http://100.x.y.z:3920/api/v1/health
```

`mujica-server` と返れば起動しています。

## 4. 音楽フォルダの権限

コンテナの中のサーバーは、一般ユーザー（番号 10001）で動きます。

| したいこと | 必要な権限 |
|---|---|
| 再生する | そのユーザーがフォルダとファイルを読めること |
| アプリから曲をアップロードする | 書き込みもできること |

アップロードを使うときは、音楽フォルダのグループの番号を調べて、`connection.env` の `MUJICA_MUSIC_GID` に指定します。

```bash
stat -c %g /path/to/music     # グループの番号
chmod -R g+w /path/to/music   # グループに書き込みを許可
```

サーバーが音楽フォルダを書き換えるのは、アップロードで新しいファイルを作るときだけです。既存のファイルは上書きも削除もしません。

## 5. 曲を取り込む

アプリで接続して、「設定 → 曲を追加」からフォルダを取り込みます（[使い方マニュアル](manual.md#2-曲を取り込む)）。

取り込みが終わると、サーバーは裏で曲を 1 曲ずつ解析します。AutoMix と画面の演出で使う情報です。

## 6. スマホから使う

サーバーは、ブラウザー版の画面も同じポートで配ります。ホーム画面に追加するには HTTPS が必要です。

1. Tailscale の管理画面で、MagicDNS と HTTPS 証明書を有効にします。
2. サーバーで次を実行します。
   ```bash
   tailscale serve --bg --https=443 http://100.x.y.z:3920
   ```
3. 表示された `https://…ts.net/` を、スマホのブラウザーで開きます。
4. ブラウザーのメニューか共有ボタンから、「ホーム画面に追加」を選びます。

> [!NOTE]
> 手順 2 は、お使いのバージョンの `tailscale serve --help` と合わせて確認してください。

## 7. 再起動に備える

マシンの起動直後は VPN のアドレスがまだ無く、コンテナがポートを開けないことがあります。`server/start-after-tailscale.sh` は、アドレスができるまで待って（最長 5 分）起動し直します。`crontab -e` に次の行を足します。

```text
@reboot /（置き場所）/mujica-player/server/start-after-tailscale.sh >> /（ログの場所）/mujica-start.log 2>&1
```

## 8. 更新する

```bash
git pull
docker compose --env-file connection.env -p mujica -f server/compose.yaml up -d --build
```

カタログはボリュームに残ります。大きな変更を含む更新の前には、バックアップを取ってください。

## 9. バックアップ

サーバーは、プレイリスト・お気に入り・スター・再生の記録を毎日書き出し、直近の 7 件をカタログと同じ場所の `backups/` に残します。同じマシンの中にあるので、アプリの「サーバーのバックアップ」で別の場所にも保存してください。

次の 2 つは、このバックアップに含まれません。

- 音楽ファイル（フォルダごと別に控えます）
- 曲の一覧、ジャケット、解析の結果（取り込み直せば作れます）

## 10. 設定の一覧

| 環境変数 | 初期値 | 内容 |
|---|---|---|
| `MUJICA_BIND` | `127.0.0.1:3920` | 待ち受けるアドレスとポート |
| `MUJICA_MUSIC_DIR` | `./music` | 音楽フォルダ |
| `MUJICA_DATABASE_PATH` | `./data/mujica.sqlite3` | カタログの場所 |
| `MUJICA_UPLOAD_DIR` | 直下 | アップロード先（音楽フォルダからの相対パス） |
| `MUJICA_PWA_DIR` | なし | ブラウザー版の画面の場所 |
| `MUJICA_WATCH` | オン | `off` で、ファイルの変更の確認をやめる |
| `MUJICA_ANALYZE` | オン | `off` で、サーバーでの曲の解析をやめる |
| `MUJICA_BACKUP` | オン | `off` で、毎日のバックアップをやめる |
| `MUJICA_BACKUP_KEEP` | `7` | 残すバックアップの数 |
| `MUJICA_FFMPEG` | `ffmpeg` | 使う ffmpeg |

Docker では、`MUJICA_BIND`・`MUJICA_DATABASE_PATH`・`MUJICA_PWA_DIR` はイメージの中で設定済みです。

## 11. Docker を使わずに動かす（開発用）

```bash
cd apps/desktop && npm ci && npm run build:pwa && cd ../..
MUJICA_BIND=127.0.0.1:3920 \
MUJICA_MUSIC_DIR=/path/to/music \
MUJICA_PWA_DIR=apps/desktop/dist-pwa \
cargo run --release --manifest-path server/Cargo.toml
```

ffmpeg がない場合も動きますが、「標準」「省容量」を選んでも元の音質で届きます。

## 12. うまくいかないとき

| 症状 | 対処 |
|---|---|
| `cannot assign requested address` で止まる | VPN がつながってから起動し直す（上の 7） |
| 起動してすぐ終了する | ログを見る。音楽フォルダが無い・開けないと、理由を表示して終了します |
| 曲が見つからない | 音楽フォルダを、番号 10001 のユーザーが読めるか |
| アップロードできない | `MUJICA_MUSIC_GID` と、グループの書き込み権限 |

ログは次で見られます。

```bash
docker compose --env-file connection.env -p mujica -f server/compose.yaml logs --tail 100
```
