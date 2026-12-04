# 引き継ぎ：Nebula スキンと、ジャケット色の標準（Claude → Codex、2026-12-04）

Claude がレート制限で止まったら、Codex がここから続ける。会話はすべて日本語。開発ルールは `CLAUDE.md`。

## 前提（開いている PR。マージはちぃの指示を待つ）

順番にマージする：#98 → #99 → #100 → この作業の PR。

| PR | ブランチ | 中身 |
|---|---|---|
| #98 | `feat/skin-signatures` | ラテ・Terminal・フォレストの塗り直しと「印」（`skins.css`） |
| #99 | `feat/dopa-skins` | D.P.G.K.モードのスキンごとの着せ替え（`dopagakiBackdrop.ts`、`--dopa-1〜3`）と、画面の名前（D.P.G.K.モード、Dpgk-Remix） |
| #100 | `feat/dpgk-remix` | 曲のつなぎ方 Dpgk-Remix（`player/beat.ts`・`remix.ts`） |

作業フォルダ：`/home/vscode/projects/mujica-gr-dopagaki`（`/home/vscode/projects/mujica-gr` は Codex の未コミットの変更があるので触らない）。
Node は `/tmp/mujica-gr-ui-tools/node/bin`、npm は `node /tmp/mujica-gr-ui-tools/npm/bin/npm-cli.js`（`apps/desktop` で `tsc --noEmit`・`test`・`run build`）。

## ちぃの依頼（原文の要点）

1. 今の「標準」スキンを、Groove か宇宙系かネオン系の名前にして、D.P.G.K.モードがオフでも宇宙っぽい外観にする。
2. 新しく「標準」を作る。D.P.G.K.モードがオフのときは今の標準の色そのまま。オンのときは、標準だけ、球体・ビームなどの演出の色を**再生中のジャケットの色**から取る。
3. 曲が替わるとき、アプリの色が前の曲の色から次の曲の色へ、パッと変わらず**にじむように**移る。

## 決めたこと（Claude の判断。ちぃが変えたければ変える）

- 宇宙系のスキンの名前は **Nebula（ネビュラ）**、テーマの id は `nebula`。名前は `themes.ts` の `THEMES` だけで変えられる。
- 「標準」の id `standard` はそのまま（保存してある設定は今の標準のまま）。Nebula は新しく足す。
- ジャケット色は、D.P.G.K.モードの演出の色 `--dopa-1〜3` だけに使う（文字やボタンの `--accent` は変えない。コントラストを守るため）。
- にじむ移り変わりは、`--dopa-1〜3` を CSS の `@property`（`syntax: "<color>"`）で登録し、`transition` で数秒かけて変える。canvas は毎フレーム計算済みの色を読むので、途中の色で描かれる。

## 手順と進み具合

- [x] 1. ブランチ `feat/nebula-skin`（#100 の上）を切り、この引き継ぎ書を書く
- [x] 2. Nebula スキン：`themes.ts` に `nebula`、`index.css` にライト／ダークの色、`skins.css` に印（オフでも星と星雲がうっすら見える背景）、`--dopa-*` は宇宙の色。`dopagakiBackdrop.ts` の `motifOf("nebula")` は宇宙
- [x] 3. ジャケットの色を取る：`player/artworkPalette.ts`（新規）。画像を小さく描いて色を集め、鮮やかで明るさの違う 3 色を選ぶ（純粋な関数はテストする）。読めない画像（CORS など）は null → ブランドの色に戻す
- [x] 4. 標準 × D.P.G.K.モードのときだけ、3 の色を `<html>` の `--dopa-1〜3` に入れる（`Dopagaki.tsx` か新しい小さな部品）。`@property` で色の変数を登録し、`transition` でにじませる
- [x] 5. 確認：型チェック・テスト・ビルド。偽のデータの本体（下）で、Nebula のライト／ダーク、標準 × オンでジャケット色が出るか撮る
- [x] 6. 仕様書（`docs/dopa-spec.md`・`docs/design.md`）、`CHANGELOG.md`、用語集を更新し、コミット・push・PR（base は `feat/dpgk-remix`）

## 追加で直したこと

- 限界突破の押し込み（`DopagakiSlider.tsx`・見本の HTML）：限界突破した瞬間に押し込みの見張りをやめていたので、指を離さずに左へ戻して押し込み直しても、限界突破しなかった。指を離すまで見張り、右端より内側へ戻したら、また切り替えられるようにした。確認用の画面の `?act=relimit` で、直す前は「100,101,80,100」、直したあとは「100,101,80,101」になることを確かめた。

## マージ（ちぃの許可済み）

- main に #102（設定画面の並び替え、Codex）が入っていたので、`feat/nebula-skin` に取り込んだ。衝突は `Settings.tsx` だけ。main の新しい作りを土台にして、曲のつなぎ方の 3 択は `SettingChoices`（`data-dopa`・`data-mix` を足した）で入れ直した。
- #98〜#101 は、#99〜#101 の base を main に変えてから #101 をマージする（まとめて main に入る）。

## 確認用の環境（この端末だけ）

- 触れる画面：`/tmp/claude-1000/s/763464394914/scratchpad/play.sh` でビルドし、偽のサーバーを差し込んだものを `http://localhost:8766/` で出す（`python3 -m http.server 8766` を `scratchpad/play` で動かす）。
- URL の指定：`?skin=standard|nebula|…&tone=dark|light&dopa=0|1&act=trail|queue|playback|songs`。
- 撮影は Windows の Chrome（headless）。`--virtual-time-budget` で待つ。

## わかっていること・メモ

- プレーヤーの「ジャケットの色を淡く重ねる」（`player/PlayerArtworkBackground.tsx`）は、画像をぼかして重ねて見せているだけで、色の値は計算していない。canvas の演出には色の値が要るので、3 で同じジャケット画像から値を取り出す。サーバーの画像に CORS の許可が無いと画素を読めない（canvas が汚染される）ので、そのときは null を返してブランドの色に戻す。
- Nebula の印（2）：D.P.G.K.モードがオフのときだけ、`.main` の背景に星（320px の区画に 8 つを繰り返す）と星雲 3 つを CSS で描く。オンのときは動く宇宙（canvas）に任せる（`.app:has(> .dopa-space)` で判定）。
- 2 の色のコントラストは確認済み（薄い文字でも 5.3 以上）。
- 4 の作り：`dopagakiTint.ts` の `useArtworkTint`（`DopagakiGalaxy` の中で呼ぶ）。標準スキン × オン × 曲がある × 色を測れた、のときだけ `<html>` の style に `--dopa-1〜3` を入れ、ほかは外す。`index.css` で `@property` に登録し、`:root` の `transition`（2.4 秒）でにじませる。球体の canvas は、`<html>` の属性・style が変わってから 2.6 秒は止まっていても描き続ける（`tintUntil`）。
- 5 の確認：偽のサーバーにジャケット画像（`scratchpad/play/api/v1/library/tracks/t*/cover`、オレンジ・青・緑・紫のグラデーション）を置き、`?cover=1&act=playrow&row=0` で曲を選んで撮影。オレンジのジャケットで、球体・星雲・破片・きらめきのボタンが赤・オレンジ・黄になることを確認。にじむ途中の様子と、実際のサーバーの画像（CORS）で色が取れるかは未確認。

## 気をつけること

- 色は生の hex を直書きしない（トークン経由）。ジャケットから取った色は値なので、`<html>` の style に入れてよい。
- コミットメッセージは 1 行の日本語。main に直接コミットしない。push と PR はちぃの許可済み、マージは指示を待つ。
