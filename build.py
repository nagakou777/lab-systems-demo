"""build.sh から、Docker の中で呼ぶ。/work/out に配る物をそろえる。"""
import compileall
import hashlib
import json
import pathlib
import py_compile
import shutil
import subprocess
import sys
import urllib.request
import zipfile

import licenses_page

PYODIDE, APP_COMMIT, PRESENCE_COMMIT = sys.argv[1:4]
SRC, WORK = pathlib.Path("/src"), pathlib.Path("/work")
OUT = WORK / "out"
WASM = ("pydantic-core", "markupsafe")   # C・Rust の部品：Pyodide が用意した版を使う


def wasm_wheels(site):
    lock = json.loads((WORK / "pyodide/pyodide-lock.json").read_text())["packages"]
    for name in WASM:
        p = lock[name]
        kept = pathlib.Path("/dl") / p["file_name"]
        if not kept.exists():
            with urllib.request.urlopen(f"https://cdn.jsdelivr.net/pyodide/v{PYODIDE}/full/{p['file_name']}") as r:
                kept.write_bytes(r.read())
        if hashlib.sha256(kept.read_bytes()).hexdigest() != p["sha256"]:
            sys.exit(f"{p['file_name']} の中身が違います")
        zipfile.ZipFile(kept).extractall(site)


def zip_dir(folder, target):
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for p in sorted(folder.rglob("*")):
            if p.is_file():
                z.write(p, p.relative_to(folder))


site = WORK / "site"
subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--no-cache-dir", "--no-deps", "--no-compile", "--only-binary=:all:",
                "--platform=any", "--target", str(site), "-r", str(SRC / "requirements.txt")], check=True)
wasm_wheels(site)
app = WORK / "app"
GYOSEKI, PRESENCE = SRC / "apps/gyoseki", SRC / "apps/presence"
shutil.copytree(GYOSEKI / "py/shims", app / "shims")
for name in ("bridge.py", "seed.py"):
    shutil.copy(GYOSEKI / "py" / name, app / name)
# 使わない物を外す（読み込みを軽くする）。外して動かなければ、試験の「起動」で分かる
for name in ("pydantic/v1", "pydantic/mypy.py", "anyio/_backends/_trio.py", "anyio/pytest_plugin.py", "bin"):
    p = site / name
    shutil.rmtree(p) if p.is_dir() else p.unlink(missing_ok=True)
for p in [*site.rglob("*.pyi"), *site.rglob("*.typed")]:
    p.unlink()
stdlib = WORK / "stdlib"
zipfile.ZipFile(WORK / "pyodide/python_stdlib.zip").extractall(stdlib)
for name in ("multiprocessing", "_pyrepl", "unittest", "pdb.py", "pydoc.py", "pydoc_data", "doctest.py", "mailbox.py", "imaplib.py", "pickletools.py",
             "optparse.py", "poplib.py", "smtplib.py", "ftplib.py", "wsgiref", "xmlrpc", "venv", "ensurepip", "lib2to3", "turtle.py", "webbrowser.py", "cProfile.py", "pstats.py"):
    p = stdlib / name
    shutil.rmtree(p) if p.is_dir() else p.unlink(missing_ok=True)
# 先に翻訳しておく（ブラウザで毎回翻訳しない）。部品と標準ライブラリは翻訳した物だけを配る。本体は、画面でコードを見せるので元の .py も配る
for folder, at in ((site, "/lib/demo-site"), (stdlib, "/lib/python314.zip"), (app, "/app")):
    only_pyc = folder is not app
    compileall.compile_dir(folder, quiet=2, stripdir=str(folder), prependdir=at, legacy=only_pyc, optimize=2 if only_pyc else -1,
                           invalidation_mode=py_compile.PycInvalidationMode.UNCHECKED_HASH)
    if only_pyc:
        for p in folder.rglob("*.py"):
            if p.with_suffix(".pyc").exists() and p != site / "anyio/__init__.py":   # anyio は自分の .py を読んで、使う所だけ読み込む
                p.unlink()


def page(src, out):
    """共通の見せ方（site/）に、アプリごとの言葉（page.json・about.html）と場面（*.js）を入れる。"""
    shutil.copytree(SRC / "site", out, dirs_exist_ok=True)
    for f in src.glob("*.js"):
        shutil.copy(f, out / f.name)
    p = json.loads((src / "page.json").read_text())
    words = {"title": p["title"], "note": p["note"], "about": (src / "about.html").read_text(),
             "boot": "\n".join(f'          <li data-step="{k}">{v}</li>' for k, v in p["boot"].items()),
             "licenses": p["licenses"], "other": f'<a href="{p["other"][0]}">{p["other"][1]}</a>', "fill": '<button id="fill" class="quiet" disabled>値だけ入れる</button>' if p["fill"] else ""}
    html = (out / "index.html").read_text()
    for k, v in words.items():
        html = html.replace("{{" + k + "}}", v)
    if "{{" in html:
        sys.exit("index.html に、埋めていない所があります")
    (out / "index.html").write_text(html)


page(GYOSEKI, OUT)
page(PRESENCE, OUT / "presence")
shutil.copytree(WORK / "presence", OUT / "presence", dirs_exist_ok=True)   # build.mjs が作った物（worker.js・app.json・sql-wasm.wasm）
(OUT / "pyodide").mkdir()
for name in ("pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "pyodide-lock.json"):
    shutil.copy(WORK / "pyodide" / name, OUT / "pyodide" / name)
zip_dir(stdlib, OUT / "pyodide/python_stdlib.zip")
zip_dir(site, OUT / "site.zip")
zip_dir(app, OUT / "app.zip")
js = OUT / "presence/licenses.json"
licenses_page.write(OUT, site, json.loads(js.read_text()), json.loads((SRC / "licenses/upstream.json").read_text()), [
    ("業績報告のデモ", "gyoseki", "業績報告システム（lab-achievement-reports）", "https://github.com/nagakou777/lab-achievement-reports", (WORK / "app/LICENSE").read_text()),
    ("在室管理のデモ", "presence", "在室管理システム（lab-presence）", "https://github.com/nagakou777/lab-presence", (WORK / "presence-app/LICENSE").read_text())],
    (SRC / "LICENSE").read_text())
js.unlink()
build = hashlib.sha256(b"".join(p.read_bytes() for p in sorted(OUT.rglob("*")) if p.is_file())).hexdigest()[:10]
(OUT / "build.json").write_text(json.dumps({"build": build, "pyodide": PYODIDE, "app": APP_COMMIT, "presence": PRESENCE_COMMIT}))
(OUT / ".nojekyll").write_text("")   # GitHub Pages に、そのまま配らせる
for p in sorted(OUT.rglob("*")):
    if p.is_file():
        print(f"{p.stat().st_size / 1e6:8.2f} MB  {p.relative_to(OUT)}")
