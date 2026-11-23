# Mujic@ GR

Qi Drive（自宅サーバー）に保存した音楽を、Windows / macOS / Android / iPhone / iPad から聴くことを目指す個人用音楽アプリです。Even G2 / R1 をスマートフォンに接続し、再生を操作する機能も Android・iOS アプリに含めます。

## リポジトリ構成

```text
apps/
├─ desktop/   # Tauri + React + TypeScript + Rust。Windows / macOS
├─ android/   # Kotlin。Android と Even G2 / R1 の操作
├─ ios/       # Swift。iPhone / iPad と Even G2 / R1 の操作
└─ server/    # Linux 上の Mujica ライブラリ API とカタログ DB
docs/         # 要件・設計・デザイン
```

Even G2 / R1 専用の独立アプリは作らず、接続するスマートフォンの Android または iOS アプリから操作します。iPad は iOS アプリの対応デバイスとして扱います。

Desktop アプリで Qi Drive 上の音声ファイルを選んでライブラリに登録します。音声データは Qi Drive に置いたまま、Mujica はファイルへの参照と音声タグを含むカタログ情報を管理します。ライブラリから削除しても、Qi Drive 上の実ファイルは削除しません。

バックエンドの初期 API は実装済みで、Windows でのコンパイル、基本テスト、ローカル Qi Drive との接続を確認しています。Desktop には接続設定、フォルダ閲覧、曲の登録・検索・再生があります。Linux ホストを使った実音源での通し確認は未実施です。Android / iOS は構成と README のみです。

## デスクトップアプリの開発

```bash
cd apps/desktop
npm install
npm run tauri dev
```

接続先が未設定ならデモモードで開き、サンプル曲の追加・検索・再生を試せます。画面だけを確認する場合は `npm run dev` でブラウザーからデモを開けます。実際のサーバーを使う場合は Tauri アプリの「接続設定」で Mujica の URL を入力し、接続テスト後に保存します。 macOS で HTTP の Tailscale サーバーを使うときは、`http://100.x.y.z:3920` の形式で Tailscale IPv4 を入力してください。アプリに含まれる通信例外はこの IP 範囲に適用されます。完全修飾の MagicDNS 名で接続する場合は HTTPS を使います。

```bash
cd apps/desktop
npm run tauri build
```

Tauri の開発前提ツールは公式の [Prerequisites](https://tauri.app/start/prerequisites/) を参照してください。

## Linux バックエンド

```bash
MUJICA_BIND=100.x.y.z:3920 \
QI_DRIVE_URL=http://100.x.y.z:9191 \
cargo run --manifest-path server/Cargo.toml
```

`MUJICA_BIND` には Linux ホストの Tailscale IP を指定します。設定項目は [server/README.md](server/README.md) を参照してください。

## ドキュメント

- [ドキュメント案内](docs/README.md)
- [要件](docs/requirements.md)
- [アーキテクチャ](docs/architecture.md)
- [バックエンド実装リファレンス](docs/backend.md)
- [デザイン](docs/design.md)
- [教科書](docs/textbook/README.md)
- [用語集](docs/glossary.md)
- [変更履歴](CHANGELOG.md)
