# サーバー構築ガイド

本書では、Linux 上に Muj¡c@ サーバーを構築する手順を説明します。Docker Compose を使用します。

現在の提供形態は、ソースコードからのイメージビルドです。インストールパッケージ（`.deb` など）は未提供です（[配布と設定の方針](server-distribution.md)）。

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
| コンテナ | アプリケーションと依存ライブラリをまとめた実行単位 |
| ボリューム | コンテナを再作成しても保持されるデータ領域 |
| カタログ | 曲の情報、プレイリスト、再生記録を保存するデータベース |
| ffmpeg | 音声変換ソフトウェア（イメージに同梱） |

## 2. 必要な環境

| 項目 | 要件 |
|---|---|
| OS | Linux（Docker、Docker Compose が利用できること） |
| データ | 音声ファイルを保存したフォルダ |
| ネットワーク | VPN（本書では Tailscale）。サーバーと再生端末の両方を接続 |

> [!WARNING]
> サーバーにはユーザー認証がありません。**インターネットに公開しないでください。** ポートは VPN のアドレスにのみ公開します。

## 3. 起動

```bash
git clone https://github.com/hachiyumolab/mujica-player.git
cd mujica-player
```

接続設定を `connection.env` に記述します。

```bash
MUJICA_TAILSCALE_IP=100.x.y.z      # サーバーの VPN アドレス（tailscale ip -4）
MUJICA_MUSIC_DIR=/path/to/music    # 音楽フォルダ
# MUJICA_MUSIC_GID=1000            # アップロードを使用する場合（4 章を参照）
# MUJICA_UPLOAD_DIR=Music          # アップロード先を音楽フォルダ内に指定する場合
```

次のコマンドで起動します。初回はイメージのビルドに数分かかります。

```bash
docker compose --env-file connection.env -p mujica -f server/compose.yaml up -d --build
```

起動を確認します。

```bash
curl http://100.x.y.z:3920/api/v1/health
```

応答に `mujica-server` が含まれていれば、起動しています。

## 4. 音楽フォルダの権限

コンテナ内のサーバーは、一般ユーザー（UID 10001）で動作します。

| 機能 | 必要な権限 |
|---|---|
| 再生 | 音楽フォルダの読み取り |
| アップロード | 読み取りと書き込み |

アップロードを使用する場合は、音楽フォルダの GID を `connection.env` の `MUJICA_MUSIC_GID` に指定します。

```bash
stat -c %g /path/to/music     # GID の確認
chmod -R g+w /path/to/music   # グループの書き込みを許可
```

サーバーによる音楽フォルダへの書き込みは、アップロード時のファイル作成に限られます。既存ファイルの上書きと削除は行いません。

## 5. 曲の取り込み

アプリをサーバーに接続し、「設定 → 曲を追加」でフォルダを取り込みます（[使い方マニュアル](manual.md#2-曲の取り込み)）。

取り込み後、サーバーはバックグラウンドで曲を順次解析します。解析結果は AutoMix と画面演出で使用します。

## 6. スマートフォンからの利用

サーバーは、API と同じポートでブラウザー版を配信します。ホーム画面への追加には HTTPS が必要です。

1. Tailscale の管理画面で、MagicDNS と HTTPS 証明書を有効にします。
2. サーバーで次のコマンドを実行します。
   ```bash
   tailscale serve --bg --https=443 http://100.x.y.z:3920
   ```
3. 表示された `https://…ts.net/` を、スマートフォンのブラウザーで開きます。
4. ブラウザーのメニューまたは共有ボタンから、「ホーム画面に追加」を選択します。

> [!NOTE]
> 手順 2 のコマンドは、使用している Tailscale のバージョンの `tailscale serve --help` で確認してください。

## 7. 再起動後の自動起動

OS の起動直後は VPN アドレスが未割り当てのため、コンテナがポートを公開できない場合があります。`server/start-after-tailscale.sh` は、アドレスの割り当てを最長 5 分待ってから起動します。`crontab -e` に次の行を追加します。

```text
@reboot /（置き場所）/mujica-player/server/start-after-tailscale.sh >> /（ログの場所）/mujica-start.log 2>&1
```

## 8. 更新

```bash
git pull
docker compose --env-file connection.env -p mujica -f server/compose.yaml up -d --build
```

カタログはボリュームに保持されます。更新の前にバックアップを取得してください。

## 9. バックアップ

サーバーは、プレイリスト、お気に入り、スター、再生記録を毎日書き出し、直近 7 件をカタログと同じ領域の `backups/` に保存します。障害に備え、アプリの「サーバーのバックアップ」で別の媒体にも保存してください。

| バックアップ対象外 | 復旧方法 |
|---|---|
| 音声ファイル | 音楽フォルダを別途バックアップ |
| 曲の一覧、ジャケット、解析結果 | 再取り込みで生成 |

## 10. 環境変数

| 環境変数 | 初期値 | 内容 |
|---|---|---|
| `MUJICA_BIND` | `127.0.0.1:3920` | 待ち受けアドレスとポート |
| `MUJICA_MUSIC_DIR` | `./music` | 音楽フォルダ |
| `MUJICA_DATABASE_PATH` | `./data/mujica.sqlite3` | カタログの場所 |
| `MUJICA_UPLOAD_DIR` | 直下 | アップロード先（音楽フォルダからの相対パス） |
| `MUJICA_PWA_DIR` | なし | ブラウザー版の配信ディレクトリ |
| `MUJICA_WATCH` | オン | `off` でファイルの変更監視を無効化 |
| `MUJICA_ANALYZE` | オン | `off` でサーバー側の曲の解析を無効化 |
| `MUJICA_BACKUP` | オン | `off` で自動バックアップを無効化 |
| `MUJICA_BACKUP_KEEP` | `7` | バックアップの保持数 |
| `MUJICA_FFMPEG` | `ffmpeg` | 使用する ffmpeg |

Docker では、`MUJICA_BIND`・`MUJICA_DATABASE_PATH`・`MUJICA_PWA_DIR` はイメージの中で設定済みです。

## 11. Docker を使わない起動（開発用）

```bash
cd apps/desktop && npm ci && npm run build:pwa && cd ../..
MUJICA_BIND=127.0.0.1:3920 \
MUJICA_MUSIC_DIR=/path/to/music \
MUJICA_PWA_DIR=apps/desktop/dist-pwa \
cargo run --release --manifest-path server/Cargo.toml
```

ffmpeg がない環境でも動作しますが、「標準」「省容量」を指定した場合も元の音質で配信します。

## 12. トラブルシューティング

| 症状 | 対処 |
|---|---|
| `cannot assign requested address` で停止する | VPN の接続後に再起動（7 章） |
| 起動直後に終了する | ログを確認。音楽フォルダが存在しないか開けない場合は、理由を出力して終了します |
| 曲が見つからない | UID 10001 の読み取り権限 |
| アップロードできない | `MUJICA_MUSIC_GID` とグループの書き込み権限 |

ログは次のコマンドで確認します。

```bash
docker compose --env-file connection.env -p mujica -f server/compose.yaml logs --tail 100
```
