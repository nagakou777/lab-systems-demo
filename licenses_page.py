"""配る部品のライセンスのページ（licenses.html）を作る。build.py が、組み立ての最後に呼ぶ。

一覧は、実際に配る物から作る（手で書いた一覧ではない）：Python の部品＝site.zip に入る dist-info、JS の部品＝build.mjs が束ねた物（licenses.json）、
それ以外（Pyodide・sql.js・pydantic-core に組み込まれた C・Rust の部品）＝licenses/upstream.json（tools/collect_licenses.py で集めた控え）。
全文の無い部品が1つでもあれば、組み立てを止める。
"""
import hashlib
import html
import json
import re
from email.parser import HeaderParser

esc = html.escape
HEAD = """<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>使っている部品のライセンス：動くデモと裏側</title>
<style>
body { max-width:900px; margin:0 auto; padding:16px; color:#1d2733; font:15px/1.7 system-ui, "Hiragino Sans", "Noto Sans JP", sans-serif; }
h1 { font-size:21px; } h2 { font-size:18px; margin-top:2em; border-bottom:1px solid #d5dce3; } h3 { font-size:15px; margin-top:1.6em; }
a { color:#0b5c8a; } ul { list-style:none; padding:0; } li { padding:5px 0; border-bottom:1px solid #e6eaee; overflow-wrap:anywhere; }
li small { display:block; color:#5b6875; } summary { cursor:pointer; padding:5px 0; overflow-wrap:anywhere; } pre { white-space:pre-wrap; overflow-wrap:anywhere; font-size:12.5px; background:#f5f7f9; padding:10px; }
</style>
</head>
<body>
"""
SCRIPT = """<script>
// 「全文」のリンクで、たたんだ全文を開く
const show = () => { const d = document.getElementById(location.hash.slice(1)); if (d?.localName === "details") { d.open = true; d.scrollIntoView(); } };
addEventListener("hashchange", show);
show();
</script>
</body>
</html>
"""


def python_parts(site):
    """site（site.zip になるフォルダ）の部品。"""
    for info in sorted(site.glob("*.dist-info"), key=lambda p: p.name.lower()):
        meta = HeaderParser().parsestr((info / "METADATA").read_text(encoding="utf-8"))
        links = dict(x.split(", ", 1) for x in meta.get_all("Project-URL", []) if ", " in x)
        source = next((v for k, v in links.items() if k.lower() in ("source", "source code", "repository", "github", "homepage")), meta.get("Home-page") or f"https://pypi.org/project/{meta['Name']}/")
        spdx = meta.get("License-Expression") or "、".join(c.rsplit(":: ", 1)[1] for c in meta.get_all("Classifier", []) if c.startswith("License ::")) or meta.get("License", "")
        texts = [f.read_text(encoding="utf-8") for f in sorted((info / "licenses").rglob("*")) if f.is_file()] if (info / "licenses").is_dir() else []
        yield {"name": meta["Name"], "version": meta["Version"], "license": spdx, "source": source, "texts": texts, "why": ""}


def write(out, site, js_parts, upstream, own, demo_text):
    """demo_text はデモの部分（このフォルダのコード）の LICENSE。own は [(見出し, デモの名前, 本体の名前, 出どころ, LICENSE の全文)]。"""
    kept = {}   # 全文 → 印。同じ全文は1つにまとめる

    def mark(text):
        text = "\n".join(line.rstrip() for line in text.replace("\r\n", "\n").strip().split("\n")) + "\n"
        return kept.setdefault(text, "t" + hashlib.sha256(text.encode()).hexdigest()[:10])

    def item(p):
        if not p["texts"] or not p["license"]:
            raise SystemExit(f"ライセンスの全文か名前が無い部品：{p['name']} {p['version']}（tools/collect_licenses.py か build.mjs を見る）")
        links = "・".join(f'<a href="#{mark(t)}">全文{i + 1 if len(p["texts"]) > 1 else ""}</a>' for i, t in enumerate(p["texts"]))
        why = f'<small>{esc(p["why"])}</small>' if p.get("why") else ""
        return f'<li><a href="{esc(p["source"])}">{esc(p["name"])}</a> {esc(p["version"])}　{esc(p["license"])}　{links}{why}</li>'

    def section(title, parts):
        note = "<p>組み立ての道具など、配っている物には入っていない部品も含みます。</p>\n" if title == rust else ""
        parts = sorted(parts, key=lambda p: p["name"].lower()) if len(parts) > 20 else parts
        return f"<h3>{esc(title)}（{len(parts)}個）</h3>\n{note}<ul>\n" + "\n".join(map(item, parts)) + "\n</ul>\n"

    for p in upstream["parts"]:
        p["texts"] = [upstream["texts"][k] for k in p["texts"]]
    rest = lambda demo, group="": [p for p in upstream["parts"] if p["demo"] == demo and p.get("group", "") == group]
    rust = "pydantic-core に組み込まれている Rust の部品"
    if len(rest("gyoseki", rust)) < 50:
        raise SystemExit("licenses/upstream.json の Rust の部品が少なすぎます（見出しの名前が違うか、集め直しに失敗している）")
    groups = {"gyoseki": [("Python を動かす土台と、組み込まれている物", rest("gyoseki")), ("Python の部品", list(python_parts(site))), (rust, rest("gyoseki", rust))],
              "presence": [("JavaScript の部品", js_parts), ("sql.js に組み込まれている物", rest("presence"))]}
    body = ['<p><a href="./">業績報告のデモ</a>・<a href="presence/">在室管理のデモ</a></p>\n<h1>使っている部品のライセンス</h1>\n'
            "<p>2つのデモが配っている、ほかの人が作った部品の一覧です。どれも、それぞれのライセンスの条件で使っています。部品の名前から元の置き場、「全文」からライセンスの文が開きます。</p>\n"]
    body.append(f'<h2 id="demo">デモの部分</h2>\n<ul><li>2つのデモの見せ方・場面・ブラウザの中で動かすしくみ　MIT　<a href="#{mark(demo_text)}">全文</a><small>下の本体と、ほかの人が作った部品は含まない（それぞれのライセンスのまま）</small></li></ul>\n')
    total = 0
    for title, demo, name, source, text in own:
        body.append(f'<h2 id="{demo}">{esc(title)}</h2>\n<ul><li><a href="{source}">{esc(name)}</a>　MIT　<a href="#{mark(text)}">全文</a><small>デモの元にしている本体。コードは変えていない</small></li></ul>\n')
        for g, parts in groups[demo]:
            body.append(section(g, parts))
            total += len(parts)
    body.append(f"<h2>ライセンスの全文（{len(kept)}種類）</h2>\n")
    for text, key in kept.items():
        first = next((x.strip() for x in text.split("\n") if re.search(r"copyright \(?c?\)?.*\d{4}|copyright.*(contributors|authors|foundation)", x, re.I)), "") or text.split("\n")[0].strip()
        body.append(f'<details id="{key}"><summary>{esc(first[:110])}</summary><pre>{esc(text)}</pre></details>\n')
    (out / "licenses.html").write_text(HEAD + "".join(body) + SCRIPT, encoding="utf-8")
    print(f"ライセンスのページ：部品 {total}個、全文 {len(kept)}種類")
