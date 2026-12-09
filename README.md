# Muj¡c@

自宅サーバーの音楽フォルダに保存した音楽を、Windows / macOS / Android / iPhone / iPad から聴くことを目指す個人用音楽アプリです。Even G2 / R1 をスマートフォンに接続し、再生を操作する機能も Android・iOS アプリに含めます。

## リポジトリ構成

```text
apps/
├─ desktop/   # Tauri + React + TypeScript + Rust。Windows / macOS
├─ android/   # Kotlin。Android と Even G2 / R1 の操作
├─ ios/       # Swift。iPhone / iPad と Even G2 / R1 の操作
└─ server/    # Linux 上の Muj¡c@ ライブラリ API とカタログ DB
docs/         # 要件・設計・デザイン
```

Even G2 / R1 専用の独立アプリは作らず、接続するスマートフォンの Android または iOS アプリから操作します。iPad は iOS アプリの対応デバイスとして扱います。

Desktop アプリで、サーバー機の音楽フォルダにある音声ファイルを選んでライブラリに登録します。音声データは音楽フォルダに置いたまま、Muj¡c@ はファイルへの参照と音声タグを含むカタログ情報を管理します。ライブラリから削除しても、音楽フォルダの実ファイルは削除しません。

デスクトップ版はほぼ完成し、PWA はモバイル版の基準になりました。Android 版では PWA に合わせた画面と再生操作に加え、バックグラウンド再生やオフライン保存を用意しています。残る機能と実機での確認項目は [Android 版の案内](apps/android/README.md) にまとめています。続いて iPhone / iPad 版を実装します。

## デスクトップアプリの開発

```bash
cd apps/desktop
npm install
npm run tauri dev
```

Desktop は端末の曲と接続先の曲を一つのライブラリに表示します。サーバーを使う場合は「設定 → 一般」で Muj¡c@ の URL を確認して保存し、端末の音声は「設定 → この端末と同期」から取り込めます。画面だけを確認する場合は `npm run dev` でブラウザーからデモを開けます。

```bash
cd apps/desktop
npm run tauri build
```

Tauri の開発前提ツールは公式の [Prerequisites](https://tauri.app/start/prerequisites/) を参照してください。

## Linux バックエンド

```bash
MUJICA_BIND=100.x.y.z:3920 \
MUJICA_MUSIC_DIR=/path/to/music \
cargo run --manifest-path server/Cargo.toml
```

`MUJICA_BIND` には Linux ホストの Tailscale IP を、`MUJICA_MUSIC_DIR` には音楽が入っているフォルダを指定します。設定項目は [server/README.md](server/README.md) を参照してください。

## ドキュメント

- [こだわりと自慢ポイント（Desktop 版）](docs/highlights.md)
- [ドキュメント案内](docs/README.md)
- [モバイル PWA の起動と配信](docs/pwa.md)
- [要件](docs/requirements.md)
- [アーキテクチャ](docs/architecture.md)
- [バックエンド実装リファレンス](docs/backend.md)
- [デザイン](docs/design.md)
- [教科書](docs/textbook/README.md)
- [用語集](docs/glossary.md)
- [変更履歴](CHANGELOG.md)
