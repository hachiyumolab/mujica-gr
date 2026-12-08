# Muj¡c@ — Brand Identity 1.3.1
**HachiyumoLab · 2026-12-08**

最初に `01_Brand_Manual/brand-manual.pdf` を読む。 / Start with the brand manual.

正式なシンボルは承認済みv1.2。主色 Mujica Orchid #B53C95 は承認済み。共通UI色は変更しない。背景別の明度調整、ロゴタイプ、タグライン候補は公開前に確認を推奨。

| Directory | 内容 / Contents |
|---|---|
| 01_Brand_Manual | PDF, DOCX, standalone HTML, Markdown |
| 02_Product_Vision | 日英のプロダクトビジョン |
| 03_Master_Assets | 承認済み原本と再生成マスター SVG/PNG/PDF |
| 04_Symbol | 承認済み主色・背景別配色・ライト・ダーク・モノクロ・小サイズ |
| 05_Wordmark | アウトライン済みロゴタイプ |
| 06_Combination_Logos | 横型・縦型 |
| 07_Platform_Icons | Windows, macOS, Linux, Apple, Android, Web, PNG |
| 08_Construction_Grid | 数値仕様と作図図 |
| 09_Generator | geometry.json, wordmark.json, generate.py |
| 10_Design_Tokens | JSON, CSS |
| 11_Previews | 見本・ピクセル検証・利用イメージ |
| 12_Quality_Assurance | 機械検証、公開前確認、参照資料 |
| 13_Brand_Usage_Policy | ブランド利用方針 |

## Build / 再生成
```bash
python -m pip install -r 09_Generator/requirements.txt
python 09_Generator/generate.py
```
CairoSVG requires Cairo native libraries; use WSL/Linux or an appropriate local installation. The script rebuilds SVG, PNG, vector PDF and platform assets from JSON. It does not rebuild the documentation or preview boards. The approved SVG is used only for regression verification. No font files are required.

## Integration / 導入
- Desktop: `07_Platform_Icons/windows/mujica.ico`, `macos/mujica.icns`, `linux/hicolor/`. Copy to app resource directory and configure your existing packaging tooling. For a Tauri/Electron project, adjust the appropriate icon path in its build configuration; repository has not been edited or inspected.
- iOS: copy AppIcon.appiconset into Assets.xcassets, or import separate layers in Icon Composer. Use Xcode to check variants and sign/export.
- Android: merge `android/res/` into your app module resources; set manifest icon and roundIcon to `@mipmap/ic_launcher` and `@mipmap/ic_launcher_round`. Check builds and OEM masks.
- Web: copy web assets and merge `manifest.icons.json` into existing manifest. Adjust URLs to deployed paths.
- CSS: merge only the desired new `--mujica-*` tokens; do not overwrite existing CSS.

## Release gates / 公開前
Native platform integration, store checks, on-device tiny-size review, formal trademark search and owner review of background-specific colors/wordmark/tagline are outstanding. No repository modifications have been made.
