# Muj¡c@ — Brand Manual 1.3.1
HachiyumoLab · 2026-12-07 · Shape v1.2
正式造形・承認済み主色／背景別配色とロゴタイプの運用案 / Approved geometry and signature color; application colors and wordmark for review.

## 01 / Brand foundation — ブランドの基盤 / Brand foundation
![ブランドの基盤 / Brand foundation](../11_Previews/brand-overview.png)

### 名称 / Naming
正式表記は Muj¡c@（ムジカ）。コード、ファイル名、内部識別子には mujica を使う。開発・管理名義は HachiyumoLab。

Use Muj¡c@ as the display name and mujica for code, filenames and internal identifiers. HachiyumoLab manages the identity.

### プロダクトビジョン / Product vision
自分の音楽に心地よく浸り、自分のライブラリを自分のスタイルで楽しめる音楽プレーヤーを目指す。機能一覧や提供状況を保証する文言ではない。

A personal music player that lets listeners immerse themselves in their music and enjoy their library their way. This is a vision, not a claim of shipped features.

### タグライン / Tagline
Your Music. Your Way. を推奨案とする。正式採用はオーナーの確認を要するため、マスターとロゴタイプには組み込まない。

Your Music. Your Way. is the recommended line, pending owner approval. It is not embedded in master assets.

### 人格 / Personality
洗練、自由、楽しさ、柔らかさ。閉じた目は没入感、真円のヘッドホンは音楽、八分音符はさりげない愛嬌を表す。

Refined, free, joyful and gentle. The closed eye signifies immersion; the circular earcup denotes listening; the eighth-note hair accessory adds personality.

## 02 / Symbol — シンボル / Symbol
![シンボル / Symbol](../11_Previews/size-preview.png)

### 原本 / Master
承認済み v1.2 の全6パスと変換を固定。髪飾りは一つの閉じた八分音符パス。目は負形、イヤーカップは同心円。波形、EQ、@、外周リングは追加しない。

Keep all six approved v1.2 paths and transforms frozen. The hair accessory is one closed eighth-note path. The eye is negative space; the earcup is concentric. Do not add waveforms, EQ, @ or an outer ring.

### 余白 / Clear space
シンボルの可視外接範囲の周囲に、1024px原本換算で最低64pxの余白を確保する。これは納品時に設定した運用規則。

Maintain at least 64 units of clear space around the visible bounds at the 1024-unit master scale. This is a delivery-stage usage rule.

### 小サイズ / Micro sizes
24px以下は音符を省略したマイクロ版を採用。通常版は32px以上を基準とする。輪郭の変形は不可。

Use the note-free micro version at 24px and below; full icon from 32px. Do not distort the outline.

## 03 / Color system — 色彩 / Color system
![色彩 / Color system](../11_Previews/brand-overview.png)

### 主役 / Primary
Mujica Orchid #B53C95 は承認済みのロゴ専用色。主アイコンは白い人物とゴールドの音符。色相とモチーフによって独自性を表す。

Mujica Orchid #B53C95 is the owner-approved signature logo color. The primary icon uses a white portrait and gold note. The hue and motifs express the identity of Muj¡c@.

### 共通トークン / Shared tokens
Blue #54A1E8 / Purple #A154E8 / Pink #E8549C / Gold #FFC24B。ライトの文字 #161E29、ダーク背景 #101010、ダーク文字 #F2F2F2。既存の操作色は変更しない。

Retain existing blue, purple, pink, gold and neutral tokens. Existing UI interaction colors remain unchanged.

### 配色規則 / Rules
アイコンはベタ塗り。グラデーション、影、光沢は禁止。ゴールドは音符だけ、ライト背景での小さい線は濃い金 #865707。UIのCSTグラデーション自体の削除は行わない。

Flat fills only for logos. No gradients, shadows or gloss. Gold appears only on the note; dark gold #865707 on light surfaces. Existing UI CST gradients are not changed.

### 確認事項 / Approval
白地：#B53C95＋#865707。黒地：#D76BB7＋#FFCF6B（今回の明度調整）。主アイコン：#B53C95＋白＋#FFC24B。UIは変更しない。

Light: #B53C95 / #865707. Dark: #D76BB7 / #FFCF6B (delivery-stage contrast adjustment). Icon: #B53C95 / white / #FFC24B. UI is unchanged.

### アプリ内の見出し / In-app heading
アプリの画面の見出し（スマホのホーム）では、主アイコンの代わりに次の形を使う。明るい地：インク #161E29 の角丸（角丸の比率は 224/1024）に、白 #FFFFFF の人物と金 #FFC24B の音符。暗い地：角丸を付けず、白い人物と金の音符の形だけを置く。どちらも音符入りのマークを 32px 以上で使う。人物は白で抜く前提のため、黒一色への反転はしない。操作部品を兼ねる小さなロゴ（デスクトップのサイドバー）は、周りのアイコンと同じ 1 色のままにする。

In-app screen headings (phone Home) use this form instead of the primary icon. Light surfaces: a white #FFFFFF portrait and gold #FFC24B note on an ink #161E29 rounded square (corner ratio 224/1024). Dark surfaces: the same portrait and note with no square. Use the full mark at 32px or larger, and do not invert the portrait to solid black. A small logo that doubles as a control (desktop sidebar) stays one color, like the icons around it.

アプリのアイコン（ファビコン、ホーム画面、各 OS）も同じ配色にする（インクの地に白い人物と金の音符）。

App icons (favicon, home screen and each OS) use the same colors: white portrait and gold note on ink.

## 04 / Wordmark — ロゴタイプと組み合わせ / Wordmark & lockups
![ロゴタイプと組み合わせ / Wordmark & lockups](../06_Combination_Logos/horizontal-light.png)

### 文字 / Lettering
Inter Display SemiBold を基に字間を −18フォント単位で調整。Muj¡c@ の6文字をアウトライン化。フォント不要で描画できる。

Inter Display SemiBold, with −18 font-unit tracking, is converted to outlines for all six characters. No font installation is needed to render the asset.

### 横型・縦型 / Lockups
横型はシンボル高224、文字高135、間隔48を基準。縦型はシンボル高260、文字高110。指定の比率を保ち、独立した開発元表記を必要時のみ添える。

Horizontal lockup: symbol height 224, wordmark height 135, gap 48. Vertical: heights 260 and 110. Keep the supplied proportions; add a separate HachiyumoLab attribution only when needed.

### 禁止 / Misuse
文字を打ち直す、@を省く、¡をiに置換する、ロゴを伸縮・回転・装飾することは避ける。ロゴタイプとタグラインは今回提案したため、公開前に確認する。

Do not retype the mark, omit @, replace ¡ with i, stretch, rotate or decorate it. Wordmark and tagline are delivery-stage proposals for owner review.

## 05 / Geometry — 数値設計 / Numeric construction
![数値設計 / Numeric construction](../08_Construction_Grid/construction-grid.png)

### 座標 / Coordinates
1024×1024。局所座標から全体座標への変換は translate(13.037037037, 55.703703704) scale(1.185185185185)。64単位のグリッドを運用基準にする。

1024×1024 canvas. Local-to-master transform: translate(13.037037037, 55.703703704) scale(1.185185185185). The construction grid is spaced at 64 master units.

### 同心円 / Earcup
局所中心 (609, 512)、外半径149、内半径111、厚さ38。音符は (443,370)、12°、1.7倍。符幹幅9.5、上端円弧半径3.5。

Local center (609,512), radii 149/111, ring width 38. Note anchor (443,370), rotation 12°, scale 1.7, stem 9.5, top arc radius 3.5.

### 再現性 / Reproducibility
geometry.json の絶対座標・円弧・ベジェ制御点が正本。3次ベジェ B(t)=(1−t)³P0+3(1−t)²tP1+3(1−t)t²P2+t³P3。黄金比による全形状の導出は行っていない。

geometry.json is the numeric source of truth. Bézier control points reproduce the approved shape; it is not claimed that every curve derives from the golden ratio.

## 06 / Implementation — プラットフォーム / Implementation
![プラットフォーム / Implementation](../11_Previews/platform-contexts.png)

### デスクトップ / Desktop
Windows ICO、macOS ICNS＋iconset、Linux hicolor、共通PNGを収録。対象プロジェクトのビルド設定に合わせて組み込む。

Windows ICO, macOS ICNS and iconset, Linux hicolor and common PNGs are supplied. Integrate into the project-specific build.

### モバイル / Mobile
iOSは角丸なし1024px画像とAsset Catalog、Apple Icon Composer用レイヤー。Androidは108dpのAdaptive Icon、API33用モノクロレイヤー、旧版PNGを収録。

iOS includes unrounded 1024px images, an asset catalog and Icon Composer import layers. Android includes 108dp adaptive icons, API 33 monochrome and legacy PNGs.

### Web / Web
favicon ICO/SVG、192/512px、maskable、apple-touch-icon、manifest用断片を収録。Android安全半径33dp、PWAは40%半径に収めた。

Favicon ICO/SVG, 192/512px, maskable, Apple touch icon and manifest fragment. Android uses a 33dp safe radius and PWA a 40% radius.

### 検証範囲 / Scope
実機・Xcode・Android Studio・ストア審査は未実施。プレビューは説明用モックアップであり実アプリ画面ではない。

No on-device testing, native build, or store review was performed. Previews are illustrative mockups, not actual screenshots.

## 07 / Governance — 品質・権利・管理 / QA & governance
![品質・権利・管理 / QA & governance](../11_Previews/pixel-inspection.png)

### 品質 / QA
元SVGとの6パス・グループ変換の一致、1024pxアルファの全ピクセル一致を機械検証。マスク安全円内の収まりも検証。小サイズの実機評価は残る。

All six paths and group transforms match the source; 1024px alpha pixels match exactly. Safe-circle containment is checked. On-device legibility remains to be tested.

### 利用 / Usage
HachiyumoLabの専有ブランド資産として管理し、紹介・報道・レビュー等の正確な参照を許可する。公式を装う利用、無断改変、フォークへの公式ブランド転用は原則許可しない。

Manage as proprietary HachiyumoLab brand assets; allow accurate referential use for reviews, press and tutorials. No impersonation, unauthorized alteration or official branding of forks.

### 公開前 / Before release
類似名称の予備検索では別の Mujica 音楽プレーヤーが存在する。正式な商標・図形類似調査と登録可能性の判断は未完了。権利表示は権利成立を保証しない。

Preliminary name search found another Mujica music player. Formal trademark and figurative similarity clearance is outstanding. A copyright notice does not establish enforceability.

### 保守 / Maintenance
geometry.json、wordmark.json、colors.json を版管理し、generate.py で再出力する。原形変更はオーナー承認を要する。

Version geometry.json, wordmark.json and colors.json; regenerate with generate.py. Shape changes require owner approval.