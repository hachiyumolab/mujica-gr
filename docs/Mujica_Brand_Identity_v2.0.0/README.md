# Muj¡c@ ブランド資料 2.0.0

HachiyumoLab・2026-12-08

まず [ブランドの手引き（PDF）](01_Brand_Manual/brand-manual.pdf) を読んでください。ロゴの色はインク・白・金です。

| フォルダ | 内容 |
|---|---|
| 01_Brand_Manual | 手引き（Markdown・HTML・PDF） |
| 02_Product_Vision | ビジョンとタグライン |
| 03_Master_Assets | 原本 |
| 04_Symbol | シンボルとアイコン |
| 05_Wordmark | ロゴタイプ |
| 06_Combination_Logos | 横型・縦型の組み合わせ |
| 07_Platform_Icons | 端末ごとのアイコン |
| 08_Construction_Grid | 形の数値と作図の図 |
| 09_Generator | 素材と手引きを作る仕組み |
| 10_Design_Tokens | 色の定義（JSON・CSS） |
| 11_Previews | 手引きに載せる見本 |
| 12_Quality_Assurance | 機械で確かめた結果と、残っている確認 |
| 13_Brand_Usage_Policy | 利用方針 |

## 作り直し

```bash
python -m pip install -r 09_Generator/requirements.txt
python 09_Generator/generate.py      # 素材と見本の画像
python 09_Generator/build_manual.py  # brand-manual.md から HTML
```

`generate.py` には Cairo のライブラリが必要です。PDF は、できた HTML をブラウザーで A4 に印刷して作ります（日本語の太字があるフォントを使う）。
