# 引き継ぎ書（Mujic@ GR）

最終更新：2026-11-26。`main` は `db4acc7`（PR #75 まで）。このメモは、次に作業する人（または次のセッション）が、何ができていて何が残っているかをすぐわかるようにするためのものです。要件は `docs/requirements.md`、設計は `docs/architecture.md`、変更履歴は `CHANGELOG.md` を正とします。

## 1. いまの状態

| 領域 | 状態 |
|---|---|
| サーバー（`server/`、Rust・Axum・SQLite） | 版 9 の DB。カタログ、取り込みジョブ、端末からのアップロード（ハッシュで重複を返す）、同期の一覧（ページ分け）、プレイリストの古い版（最大 10 件）。`cargo test --locked` 32 件成功 |
| デスクトップ（`apps/desktop`、Tauri v2・React） | 端末のライブラリ（F17）、端末↔サーバーの比較・送信・取り込み、プレイリストの同期（ID で対応づけ）、未アップロードの印、同期前の警告、再生の判断の関数化。`npm test` 97 件成功。CI の Tauri（Ubuntu・Windows・macOS）は成功 |
| Android（`apps/android`、Kotlin・Compose・Media3） | 接続、曲の一覧・検索、プレイリストの作成・変更・削除・並べ替え、曲の保存（オフライン再生）、端末の音声の送信、フォルダの一括取り込み。単体テストと Debug ビルドは CI で成功。**実機では未確認** |
| iOS | 配置先と README のみ |
| Even G2 / R1 | 未着手（SDK の情報と実機が要る） |

## 2. このセッションで main に入った主な PR

- #56〜#57：プレイリストの同期（名前の統合をやめ、ID で対応づける）
- #58〜#60：ドキュメントと未アップロード判定の関数化
- #61：サーバーのプレイリストの古い版を残す（`playlist_versions` 表、DB 版 9、`GET /api/v1/playlists/{id}/versions`）
- #62：同期の前に、サーバーに無い曲があれば件数を出して確認する
- #63〜#69：テストの追加（Qi Drive の障害、参照先の付け替え、タグの読み直し、取り込みジョブ、同期の一覧のページ幅）
- #64：再生のシークと「前の曲」の判断を `player/transport.ts` に切り出してテスト
- #70〜#75：Android の土台から、プレイリスト・保存・編集・並べ替え・送信・取り込みまで

## 3. 決めたこと（ユーザーの判断）

- サーバーのプレイリストも、変える前の版を残す（最大 10 件）。
- 同期の前に、アップロードしていない曲がプレイリストにあれば警告して確認する。自動では送らない。
- 「サーバーの曲を正とする」：端末とサーバーは内容のハッシュで同じ曲として一つだけ持つ。端末の音声は、アップロード後もそのまま残す（削除はしない）。
- 端末の音声を消す方針（B・C）は選ばなかった。変える場合は、ユーザーに確認すること。

## 4. 残っている作業（優先度順）

1. **実機での確認（最優先）**。ユーザー本人が行う。
   - デスクトップ：再生・端末への取り込み・プレイリスト同期。
   - Android：バックグラウンド再生、ロック画面の操作、保存、送信、取り込み、プレイリストの編集。
2. **設計書の Android の行が古い**。`docs/architecture.md` の「8. 実装状況」の「Android / iOS」の行は、まだ「配置先と README のみ」のまま。Android の行を分けて、今の機能に合わせる必要がある。（この変更は、編集の権限が拒否されて入っていない。）
3. Android のドラッグでの並べ替え（今は「↑」「↓」）。
4. Android の端末のライブラリへの取り込み（デスクトップの F17 相当）。
5. iOS のネイティブ実装。
6. Even G2 / R1 の連携（F12）。Even の SDK の情報と実機が要る。

## 5. 作業の決まり（CLAUDE.md より）

- `main` へ直接コミットしない。ブランチを切って PR。マージは CI が全部成功してから。
- 確認は、判断が要るものだけ。コミットメッセージは一行の日本語（Co-Authored-By は付けてよい）。
- `git push --force` と、確認のない `git push` はしない。
- DB の破壊的な変更（DROP・TRUNCATE・既存データの削除）は、必ず確認する。今回の版 9 の移行は表の追加だけ。
- 依存の追加は、Android の Gradle（OkHttp）を含めて、明示した範囲だけ。

## 6. 検証のしかた

```bash
# サーバー
cargo test --locked --manifest-path server/Cargo.toml

# デスクトップ（TypeScript）
cd apps/desktop && npm test && npx tsc --noEmit -p .

# Android（ローカルには JDK・Android SDK が無いので、CI の android ジョブで確かめる）
cd apps/android && gradle testDebugUnitTest assembleDebug
```

- デスクトップの `mujica.rs` と `local.rs` のテストは、Tauri の系統ライブラリが無いローカルでは動かない。CI の `desktop-tauri` で確かめる。
- Android は Gradle ラッパー（`gradlew`）を入れていない。CI は Gradle 8.7 を直接入れて動かしている。Android Studio で開いたときに、ラッパーが作られる。

## 7. 既知の問題・注意

- **Android は一度もコンパイルを手元で確かめていない**。CI で確かめたのは、単体テストと Debug ビルドまで。実行時の動きは未確認。
- Android の通信は、平文の HTTP を許している（Mujica は個人の tailnet の中で動かす前提。認証はない）。
- 変更の送信（PATCH・DELETE・PUT）は OkHttp で送る。読み取りは `HttpURLConnection`。
- プレイリストの変更は、いまは全部の曲の並びを送って置き換える（同時に別の端末で変えると、後の送信が勝つ）。
- 端末のライブラリへの取り込み（デスクトップ F17）は Android に無い。
- サーバーの一覧の分割読み（`/api/v1/sync/manifest`）は、プレイリストを最初のページにだけ載せる。
- ローカルの git に、マージ済みの古いブランチが多く残っている（`feat/*`、`docs/*` など）。削除はまだしていない。必要なら、ユーザーに確認してから消す。
- このセッションでは、シェルの権限要求や編集の拒否が何度も起きた（「Stream closed」や「Denied by user」）。拒否が続くときは、回避せずに報告すること。

## 8. 参照

- 要件：`docs/requirements.md`（F1〜F19。F10〜F12 がモバイルと Even）
- 設計：`docs/architecture.md`（同期の設計、プレイリストの同一性、端末のライブラリ）
- API：`docs/backend.md`
- 互換：`docs/qi-drive-compat.md`
- Android：`apps/android/README.md`
- 変更履歴：`CHANGELOG.md`（Unreleased の「追加」）
