# 指示書：Android 版を PWA に合わせる（2026-12-11）

この指示書は、Android SDK とエミュレーターがある Linux 機で作業する担当に向けたものです。
作業の前に、[`CLAUDE.md`](../CLAUDE.md) を読んでください（日本語で書く、`main` へ直接コミットしない、公開リポジトリに書かないもの、など）。

## 1. 目的

**PWA のスマホ版に入っている機能・操作・演出を、Android アプリ（`apps/android`）にも入れる。**
今後 PWA のスマホ版を変えるときも、Android を同じ作業の範囲に含めます。

## 2. 今の状態

- ブランチ：`feat/android-parity`（`main` の 1.0.2 から分岐）。PR はまだ作っていません。
- コミット `3e0c445` に、再生画面まわりの実装が入っています。
- **Android 側は、一度もコンパイルしていません。** 書いた環境に JDK と Android SDK が無かったためです。
- PWA 側（演出の作り直し）は、型チェック・テスト 494 件・PWA のビルドが通っています。見た目は未確認です。

| 入れたもの | 主なファイル（`apps/android/app/src/main/java/com/hachiyumolab/mujica/`） |
|---|---|
| 再生画面を、下から出るシートにする（指で下げて閉じる。下げた分だけ後ろの画面が濃くなる） | `PlayerSheet.kt`、`MainActivity.kt` |
| 左右に払って曲送り（再生画面と下の小さなプレーヤー） | `TrackSwipe.kt`、`PlaybackScreen.kt` |
| ダブルタップの 10 秒送り・戻しを、画面の左右のどこでも使えるようにする。演出を作り直す | `DoubleTapSeek.kt`、`PlaybackScreen.kt` |

## 3. 最初にやること：ビルドと確認

必要なものは、JDK 17、Android SDK（compileSdk 34）、Gradle 8.7 です（Gradle ラッパーは同梱していません）。

```bash
git fetch && git switch feat/android-parity
cd apps/android
gradle testDebugUnitTest assembleDebug
gradle installDebug   # エミュレーターを起動してから
```

コンパイルエラーやテストの失敗は、このブランチで直してください。

### 確認用のサーバー

**実運用のサーバーとカタログは使わないでください。** 一時的なカタログと、確認用の音楽フォルダ（数曲。30 秒以上の曲を含める）で、別のポートに起動します。

```bash
MUJICA_BIND=127.0.0.1:3999 \
MUJICA_MUSIC_DIR=<確認用の音楽フォルダ> \
MUJICA_DATABASE_PATH=<一時フォルダ>/mujica.sqlite3 \
cargo run --manifest-path server/Cargo.toml
```

エミュレーターからは、接続先を `http://10.0.2.2:3999` にします。

### エミュレーターで確かめること

再生画面を指で下げる

- [ ] 下の小さなプレーヤーを押すと、再生画面が下から出る
- [ ] 指で下げると付いて動き、後ろの画面がだんだん濃くなる
- [ ] 少し下げて離すと戻り、大きく下げるか素早く払うと閉じる
- [ ] 縦向き・横向きの両方で下げられる
- [ ] 閉じるボタンと、戻る操作でも閉じる
- [ ] 再生キューの一覧は、普通にスクロールできる（画面が下がらない）
- [ ] 閉じたあと、一覧のスクロール位置が保たれている
- [ ] D.P.G.K.モードで、後ろの画面や下のタブが重なって見えない

曲送りと 10 秒送り・戻し

- [ ] 再生画面を左へ払うと次の曲、右へ払うと前の曲。短く払ったときは変わらない
- [ ] 下の小さなプレーヤーでも同じ。押すと再生画面が開く
- [ ] シークバーの操作中に、曲送りやシートの移動が起きない
- [ ] 左右のダブルタップで 10 秒戻る・進む。中央では何も起きない
- [ ] ボタンと、下の操作のすき間では反応しない
- [ ] 演出（半円の光、波紋、順に光る矢印、「−10」「+10」）が、明るいテーマと暗いテーマの両方で見える
- [ ] アーティスト名とアルバム名を押すと、そのページが開く

PWA の演出も、`apps/desktop` の `npm run dev:pwa` を同じ幅で開いて見比べてください。

### 気を付けるところ

- Compose の BOM は `2024.06.00`（Compose 1.6 系）です。`NestedScrollSource` は `Drag` を使っています。
- シートは、`draggable` と `nestedScroll` の両方で指の動きを受けます。スクロールできる中身の上と、それ以外の場所の両方を試してください。
- 数値（閉じる距離は高さの 25%、曲送りは 128dp、演出は 0.7 秒）は、PWA に合わせています。

## 4. 残っている作業（1 つずつ PR にする）

上から順に進めます。どれも大きいので、始める前に、作る範囲と分け方を利用者に説明してください。

| 順番 | 内容 | PWA 側の手本（`apps/desktop/src/`） | 仕様 |
|---|---|---|---|
| 1 | **AutoMix と Dpgk-Remix**：曲を事前に解析してつなぎ方を決め、DJ の技をかける | `player/audioProfile.ts`、`beat.ts`、`tail.ts`、`remix.ts`、`djfxPlan.ts`、`djfxEngine.ts`、`useAudioEffects.ts` | [`playback-spec.md`](playback-spec.md) |
| 2 | **D.P.G.K. の演出一式** | `Dopagaki*.tsx`、`dopagaki*.ts`、`player/ModeFx.tsx` | [`dopa-spec.md`](dopa-spec.md) |
| 3 | **ゲーム**（クイズ・アーティスト検定、スコアボード、端末間の同期） | `game/`、`screens/Game.tsx` | [`game-spec.md`](game-spec.md)、[`game-guide.md`](game-guide.md) |

- 今の Android は、固定長のクロスフェード（`PlaybackCrossfade.kt`）だけです。
- 曲のつなぎ方や点数の決め方は、**PWA と同じ数値・同じ結果**にします。画面を使わない判断の部分は、PWA のテストと同じ入力で Kotlin の単体テストを書いてください。
- Dpgk-Remix の聞こえ方は、利用者が実機で聴いて確認済みです。勝手に調整しないでください。
- 画面の言葉は、PWA の日本語（`apps/desktop/src/i18n/`）と同じにします。

## 5. 決まり

- 依存の追加は、先に利用者へ確認します。
- `git push` は、利用者の確認を取ってからにします。マージは利用者の指示を待ちます。
- 確認に使う画面の写真は、リポジトリに入れません。
- 終わったら、`CHANGELOG.md` と `apps/android/README.md`（「PWA との差と実機確認」）を更新し、この指示書のチェック欄と「今の状態」を書き直します。
- 報告は、確かめたことと、確かめていないことを分けて書きます。
