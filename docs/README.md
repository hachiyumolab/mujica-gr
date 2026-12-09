# ドキュメント案内

## アーティストタグの書き方

Desktop のアーティスト一覧は、曲の「アーティスト（`ARTIST`）」欄を使います。複数の名前は半角セミコロンと半角スペースの組み合わせ `; ` で区切ります。「アルバムアーティスト（`ALBUMARTIST`）」欄は、同じアルバムの曲をまとめるために使います。アーティスト一覧の並び順の右にある「アルバムアーティストのみ」を押すと、この欄に記入された名義で一覧を見られます。未記入の曲は絞り込みから外れます。

| ARTIST の入力例 | 曲が表示されるページ |
| --- | --- |
| `Aimer; milet` | Aimer、milet |
| `AC/DC` | AC/DC |
| `キャラA（CV: 声優X）` | キャラA、声優X |
| `声優X; キャラA（CV: 声優X）` | 声優X、キャラA |
| `After the Rain` | After the Rain |
| `After the Rain; まふまふ; そらる` | After the Rain、まふまふ、そらる |
| `ユニットA; キャラX（CV: 声優X）; キャラY（CV: 声優Y）` | ユニットA、キャラX、声優X、キャラY、声優Y |

キャラソンは全角のかっこ `（ ）` を使い、`CV:` のコロンとその後のスペースは半角にします。半角かっこの `キャラA(CV: 声優X)` やスペースを省いた `Aimer;milet` は、それぞれ一つの名前として扱われます。

ユニット名義の曲はユニット名を入れます。個人のページからも探したい場合は、その曲にクレジットされたメンバーやゲストを併記できます。単独で併記した声優名が CV 表記にも出ている場合、その声優のページには同じ曲が一度だけ表示されます。

一括でタグを点検するときは、空欄や区切り、かっこの表記を確認し、対象ファイルの相対パス・現在の値・修正案・理由を控えます。記号が名前に含まれるか判断できないものは、元のクレジットを確認します。

Qi Drive 上の既存曲のタグを編集したら、Muj¡c@ でタグを再スキャンすると表示に反映されます。フォルダ名やファイル名も変えた場合は、曲 ID を引き継ぐために改名後のパスへ再リンクできます。 [再スキャンと再リンクの仕様](backend.md#post-apiv1librarytracksidrescan)

## 仕様書と設計書

- [ブランドマニュアル（PDF）](Mujica_Brand_Identity_v2.0.0/01_Brand_Manual/brand-manual.pdf) — ブランドの説明とアイコン・ロゴの使い方。
- [ブランド資料一式](Mujica_Brand_Identity_v2.0.0/README.md) — マニュアル、マスター素材、各端末向けアイコン。
- [インストーラー（Windows `.exe`・Mac `.dmg`）](installer.md) — 作り方、最初に開くときの警告、入れ替えの注意。
- [サーバーの配り方と設定の方針（Docker）](server-distribution.md) — イメージの配り方、使う人の手順、設定をどこでやるか、更新とバックアップ（目指す形の案）。
- [こだわりと自慢ポイント（Desktop 版）](highlights.md) — 紹介文や PR に使う、実装してある機能の一覧。
- [要件定義](requirements.md) — 何を作るか、対応 OS、MVP と後続機能。
- [音楽ファイルのタグと音声情報](tag-spec.md) — 読み取る項目、ジャケット、アーティスト分類と再スキャン。
- [残っている作業と次の進め方](handover.md#4-残っている作業と次の進め方) — デスクトップの仕上げとモバイルの PWA 先行案。
- [モバイル PWA](pwa.md) — 起動、非公開 HTTPS での配信、スマホでの確認手順。
- [再生の振り返りと発見の仕様](listening-spec.md) — 再生履歴、時期ごとのプレイリスト、おすすめ再生の画面と保存。
- [Desktop の端末バックアップ](desktop-backup-spec.md) — 保存範囲、復元時の照合、サーバー側で次に扱う項目。
- [アーキテクチャ設計](architecture.md) — Desktop / mobile / backend / Qi Drive の役割、DB、API。
- [Backend 実装リファレンス](backend.md) — 実装済み API、DB、タグ読み取り、エラー、設定。
- [デザインシステム](design.md) — Desktop UI の見た目とデザイントークン。
- [仕様・オートミックスと音量ノーマライズ](playback-spec.md) — 波形から決めるつなぎ方、ノーマライズの数字、本物の曲での検証の結果と道具。
- [仕様・ダウンロード品質とスマートダウンロード](download-spec.md) — F25・F26 の数字と理由、しくみ、配備。
- [仕様（案）・ドラッグでアップロード](upload-spec.md) — どの端末からでも曲を入れられるようにする要件の案（実装は確認待ち）。
- [開発ノート・固定した一覧見出しの隙間](issue/sticky-header-gap.md) — 実機で撮れた症状、余白と背景の原因、再確認の手順。
- [教科書](textbook/README.md) — 実装の流れと設計判断の学習用資料。
- [用語集](glossary.md) — リポジトリ内の技術用語。
- [変更履歴](../CHANGELOG.md) — 変更の記録。

## いまの構成

- `apps/desktop/` — Tauri / React / Rust の Desktop アプリ。
- `apps/android/` — Kotlin アプリの予定地。
- `apps/ios/` — Swift アプリの予定地。
- `server/` — Rust API と SQLite カタログ。Linux で動かす。

Desktop には接続設定、曲の登録・一覧・再生とデモモードがあります。Android / iOS は配置先と README のみです。backend は Windows のローカル Qi Drive で基本の結合確認を実施済みです。API の現状は [アーキテクチャ設計](architecture.md#初期カタログ-api) と [backend README](../server/README.md) を参照してください。
