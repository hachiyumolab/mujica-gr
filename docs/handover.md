# 引き継ぎ書（Mujic@ GR）

最終更新：2026-11-26。作業ブランチ `feat/desktop-music-ia` の変更を引き継ぐメモです。開始時点の `main` は `6177548`（PR #77 まで）。要件は `docs/requirements.md`、設計は `docs/architecture.md`、変更履歴は `CHANGELOG.md` を正とします。

## 1. いまの状態

| 領域 | 状態 |
|---|---|
| サーバー（`server/`、Rust・Axum・SQLite） | 版 9 の DB。カタログ、取り込みジョブ、端末からのアップロード（ハッシュで重複を返す）、同期の一覧（ページ分け）、プレイリストの古い版（最大 10 件）。`cargo test --locked` 32 件成功 |
| デスクトップ（`apps/desktop`、Tauri v2・React） | 従来のライブラリ、端末↔サーバー同期、プレイリスト機能に加え、音楽中心のナビゲーション、アーティスト／アルバム／最近追加／検索、履歴による戻る・進む、キューパネル、整理した設定画面を実装。根拠は `docs/desktop-ux.md`。このブランチで `npm test` 143 件成功、ブラウザーのデモで画面と操作を確認済み（作業時の記録）。実機（Tauri）と実サーバー接続での確認は未実施。 |
| Android（`apps/android`、Kotlin・Compose・Media3） | 接続、曲の一覧・検索、プレイリストの作成・変更・削除・並べ替え、曲の保存（オフライン再生）、端末の音声の送信、フォルダの一括取り込みを維持し、画面をライブラリ／プレイリスト／検索／設定に再構成。画面状態・ナビゲーションを分割し、端末の音声参照と再生 UI を追加。変更後のローカルビルド・実機確認は未実施。 |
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
- Desktop のサイドバーは音楽に特化し、同期などの管理は設定に集める（2026-11-26、ユーザーの要望）。Spotify・Apple Music・Windows のメディア プレーヤーを参考に、配置・並び順・レイアウトの根拠を `docs/desktop-ux.md` に書いてから作る。
- **未決**：行のクリックで再生（今の要件）か、ダブルクリックで再生（参考アプリすべての動き）か。`docs/desktop-ux.md` 12 章。ユーザーに確認すること。

## 4. 残っている作業（優先度順）

1. **実機での確認（最優先）**。ユーザー本人が行う。
   - デスクトップ：再生・端末への取り込み・プレイリスト同期。
   - Android：バックグラウンド再生、ロック画面の操作、保存、送信、取り込み、プレイリストの編集。
2. Android のドラッグでの並べ替え（今は「↑」「↓」）。
3. Android の端末のライブラリへの取り込み（デスクトップの F17 相当）。
4. iOS のネイティブ実装。
5. Even G2 / R1 の連携（F12）。Even の SDK の情報と実機が要る。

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

## 9. このブランチの引き継ぎ

- 変更の中心は Desktop の画面・ナビゲーション・再生キュー再編と Android の Compose 画面再編。設計根拠は `docs/desktop-ux.md` と `docs/android-ux.md`。
- `apps/desktop/src/screens/Library.tsx` は画面単位の実装に分割して削除した。新しい `screens/library/`、`screens/settings/`、`shell/`、`ui/` を含む。
- Android の `MainActivity.kt` はアプリ起動の薄い入口にし、画面は `ui/` 以下へ分割した。`Browse.kt`、`Navigation.kt` と関連テストを追加。
- このブランチの `docs/architecture.md` は Android の実装状況を更新済み。`CHANGELOG.md`、`docs/requirements.md`、`docs/glossary.md` も今回の変更に合わせて更新。
- 次の確認：変更後のデスクトップ `npm test` と `npx tsc --noEmit -p .`、Android の unit test と Debug build を実行し、失敗があれば直す。Tauri 実機・実サーバー接続・Android 実機は別途確認する。
- Desktop の曲行クリック／ダブルクリックの再生仕様は未決。`docs/desktop-ux.md` 12 章を読み、ユーザーに確認する。
- PR 作成時は、Desktop と Android の画面再編、追加したナビゲーション／ライブラリ機能、実機未確認を本文に記載する。
