#!/usr/bin/env python3
"""brand-manual.md から、画像を埋め込んだ 1 枚の HTML を作る（依存なし）。PDF はこの HTML をブラウザーの印刷で作る。"""
from pathlib import Path
import base64, html, re

R = Path(__file__).resolve().parents[1]
D = R / "01_Brand_Manual"


def inline(text):
    text = html.escape(text, quote=False)
    text = re.sub(r"`([^`]+)`", r"<code>\1</code>", text)
    text = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", text)
    return re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r'<a href="\2">\1</a>', text)


def image(alt, src):
    data = base64.b64encode((D / src).resolve().read_bytes()).decode()
    return f'<img alt="{html.escape(alt)}" src="data:image/png;base64,{data}">'


def convert(markdown):
    out, rows, items = [], [], []

    def flush():
        if rows:
            head, *body = [[inline(c.strip()) for c in r.strip("|").split("|")] for r in rows if not re.fullmatch(r"[|\- ]+", r)]
            out.append("<table><tr>" + "".join(f"<th>{c}</th>" for c in head) + "</tr>"
                       + "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in body) + "</table>")
            rows.clear()
        if items:
            out.append("<ul>" + "".join(f"<li>{inline(i)}</li>" for i in items) + "</ul>")
            items.clear()

    for line in markdown.split("\n"):
        picture = re.fullmatch(r"!\[([^\]]*)\]\(([^)]+)\)", line)
        heading = re.match(r"(#+) (.*)", line)
        if line.startswith("|"):
            rows.append(line)
        elif line.startswith("- "):
            items.append(line[2:])
        else:
            flush()
            if picture:
                out.append(image(*picture.groups()))
            elif heading:
                level = len(heading.group(1))
                out.append(f"<h{level}>{inline(heading.group(2))}</h{level}>")
            elif line:
                out.append(f"<p>{inline(line)}</p>")
    flush()
    return "\n".join(out)


STYLE = (
    "body{font-family:system-ui,'Noto Sans JP','Noto Sans CJK JP',sans-serif;color:#161e29;background:#fff;"
    "max-width:760px;margin:0 auto;padding:32px;line-height:1.75}"
    "h1{font-size:28px}h2{font-size:21px;margin-top:40px;border-bottom:2px solid #161e29;padding-bottom:6px}"
    "h3{font-size:16px;margin-bottom:0}img{display:block;max-width:100%;margin:16px 0}"
    "table{border-collapse:collapse;width:100%;margin:12px 0;font-size:14px}th,td{border:1px solid #d4dbe4;padding:6px 10px;text-align:left}"
    "th{background:#f4f6f9}code{background:#f4f6f9;padding:0 4px;border-radius:4px}a{color:#255da5}"
    "@media print{body{padding:0;max-width:none}h2{break-after:avoid}img,table{break-inside:avoid}}"
)
page = ('<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>Muj¡c@ ブランドの手引き</title>'
        f"<style>{STYLE}</style></head><body>\n{convert((D / 'brand-manual.md').read_text(encoding='utf-8'))}\n</body></html>\n")
(D / "brand-manual.html").write_text(page, encoding="utf-8")
