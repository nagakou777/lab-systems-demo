"""部品そのものに全文が付いていないライセンスを、元の置き場から集めて licenses/ に控える（結果は Git に入れる）。
Pyodide・pydantic-core・sql.js の版を上げたときに、下の版を合わせて流し直す： python3 -I tools/collect_licenses.py
"""
import concurrent.futures as cf
import hashlib
import io
import json
import pathlib
import re
import tarfile
import tomllib
import urllib.request

OUT = pathlib.Path(__file__).resolve().parent.parent / "licenses"
RAW = "https://raw.githubusercontent.com/"
PYODIDE, EMSCRIPTEN, PYTHON, CORE = "314.0.8", "5.0.3", "3.14.2", "2.41.5"   # Pyodide の Makefile.envs と、pyodide-lock.json の pydantic-core
RUST = "1.97.1"   # pydantic-core を作った Rust。wheel の .so に残る /rustc/<commit>/ を見て、その commit の src/version で分かる
# Rust の標準ライブラリが使う外の部品のうち、ブラウザ用（emscripten）に入りうる物。ほかの OS 用・試験用は除いた
STD = {"addr2line", "adler2", "cfg-if", "foldhash", "gimli", "hashbrown", "libc", "memchr", "miniz_oxide", "object", "rustc-demangle"}
EM = f"{RAW}emscripten-core/emscripten/{EMSCRIPTEN}/"
SQLITE = "SQLite はパブリックドメイン（著作権の主張が無い）です。作者の説明：https://www.sqlite.org/copyright.html\n"
# (使う所, 名前, 版, ライセンス, 出どころ, [全文の URL か、そのままの文], 説明)。版は Pyodide の cpython/Makefile と、emscripten の tools/ports から
FIXED = [
    ("gyoseki", "Pyodide", PYODIDE, "MPL-2.0", f"https://github.com/pyodide/pyodide/tree/{PYODIDE}", [f"{RAW}pyodide/pyodide/{PYODIDE}/LICENSE"],
     "ブラウザで Python を動かす土台。wasm と JS は変えずに配っている。Python の標準ライブラリの束だけは、使わない物を外し、翻訳した形（.pyc）にしてある。元のソースは出どころのリンクから取れる"),
    ("gyoseki", "hiwire", "6a1e672", "MPL-2.0", "https://github.com/pyodide/hiwire/tree/6a1e67280a15d929ebeceee54a6358c9c8d5f697",
     [f"{RAW}pyodide/hiwire/6a1e67280a15d929ebeceee54a6358c9c8d5f697/LICENSE"], "Pyodide に組み込まれている。元のソースは出どころのリンクから取れる"),
    ("gyoseki", "CPython", PYTHON, "PSF-2.0 ほか", f"https://github.com/python/cpython/tree/v{PYTHON}",
     [f"{RAW}python/cpython/v{PYTHON}/LICENSE", f"{RAW}python/cpython/v{PYTHON}/Doc/license.rst"],
     "Python の本体と標準ライブラリ。2つ目の全文は、CPython に取り込まれている物（expat・libmpdec・HACL*・mimalloc など）の分"),
    ("gyoseki", "libffi", "f08493d", "MIT", "https://github.com/libffi/libffi/tree/f08493d249d2067c8b3207ba46693dd858f95db3",
     [f"{RAW}libffi/libffi/f08493d249d2067c8b3207ba46693dd858f95db3/LICENSE"], "Pyodide に組み込まれている"),
    ("gyoseki", "liblzma（XZ Utils）", "5.2.2", "パブリックドメイン", "https://github.com/tukaani-project/xz/tree/v5.2.2", [f"{RAW}tukaani-project/xz/v5.2.2/COPYING"], "Pyodide に組み込まれている（liblzma だけ）"),
    ("gyoseki", "Zstandard", "1.5.7", "BSD-3-Clause", "https://github.com/facebook/zstd/tree/v1.5.7", [f"{RAW}facebook/zstd/v1.5.7/LICENSE"], "Pyodide に組み込まれている"),
    ("gyoseki", "zlib", "1.3.1", "Zlib", "https://github.com/madler/zlib/tree/v1.3.1", [f"{RAW}madler/zlib/v1.3.1/LICENSE"], "Pyodide に組み込まれている"),
    ("gyoseki", "bzip2", "1.0.6", "bzip2-1.0.6", "https://github.com/emscripten-ports/bzip2/tree/1.0.6", [f"{RAW}emscripten-ports/bzip2/1.0.6/LICENSE"], "Pyodide に組み込まれている"),
    ("gyoseki", "SQLite", "3.39.0", "パブリックドメイン", "https://www.sqlite.org/", [SQLITE], "Pyodide に組み込まれている"),
    ("gyoseki", "Rust の標準ライブラリ", RUST, "MIT OR Apache-2.0", f"https://github.com/rust-lang/rust/tree/{RUST}", [f"{RAW}rust-lang/rust/{RUST}/LICENSE-MIT"], "pydantic-core に組み込まれている"),
    ("presence", "SQLite", "", "パブリックドメイン", "https://www.sqlite.org/", [SQLITE], "sql.js に組み込まれている"),
    *[(demo, name, EMSCRIPTEN if demo == "gyoseki" else "", spdx, "https://github.com/emscripten-core/emscripten", [EM + path], why)
      for demo, host in (("gyoseki", "Pyodide"), ("presence", "sql.js"))
      for name, spdx, path, why in (
          ("Emscripten", "MIT OR NCSA", "LICENSE", f"{host} を wasm にする道具。動かすための JS と C の部分が入っている"),
          ("musl", "MIT", "system/lib/libc/musl/COPYRIGHT", f"C の標準ライブラリ。{host} に組み込まれている"),
          ("LLVM の compiler-rt・libc++", "Apache-2.0 WITH LLVM-exception", "system/lib/compiler-rt/LICENSE.TXT", f"{host} に組み込まれている"))],
]
NOT_LINKED = {"r-efi", "wit-bindgen-rt"}   # UEFI・WASI のときだけ使う部品。Pyodide 用（emscripten）の pydantic-core には入らない
WANTED = re.compile(r"^(licen[cs]e|copying|copyright|notice|unlicense)", re.I)


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "license-collector"}), timeout=60) as r:
        return r.read()


texts = {}


def keep(text):
    text = "\n".join(line.rstrip() for line in text.replace("\r\n", "\n").strip().split("\n")) + "\n"
    key = hashlib.sha256(text.encode()).hexdigest()[:12]
    texts[key] = text
    return key


def fixed(row):
    demo, name, version, spdx, source, bodies, why = row
    return {"demo": demo, "name": name, "version": version, "license": spdx, "source": source, "why": why,
            "texts": [keep(get(b).decode() if b.startswith("https://raw.") else b) for b in bodies]}


def crate(p):
    """crates.io の配布物。中身は Cargo.lock の checksum と照らす。"""
    data = get(f"https://static.crates.io/crates/{p['name']}/{p['name']}-{p['version']}.crate")
    if hashlib.sha256(data).hexdigest() != p["checksum"]:
        raise SystemExit(f"{p['name']} の中身が Cargo.lock と違います")
    tar = tarfile.open(fileobj=io.BytesIO(data))
    top = f"{p['name']}-{p['version']}/"
    meta = tomllib.loads(tar.extractfile(top + "Cargo.toml").read().decode())["package"]
    files = [m for m in tar.getmembers() if m.isfile() and m.name.count("/") == 1 and WANTED.match(m.name.split("/")[1])]
    spdx = meta.get("license", "")
    mit = [m for m in files if "mit" in m.name.lower().split("/")[1]]
    if mit and re.search(r"\bMIT\b", spdx) and re.search(r"\bOR\b|/", spdx) and " AND " not in spdx:   # どちらかを選べる物は MIT を選ぶ
        files = mit
    return {"demo": "gyoseki", "name": p["name"], "version": p["version"], "license": spdx, "source": meta.get("repository") if "/tree/" not in meta.get("repository", "/tree/") else f"https://crates.io/crates/{p['name']}",
            "why": "", "group": "pydantic-core に組み込まれている Rust の部品", "texts": [keep(tar.extractfile(m).read().decode("utf-8", "replace")) for m in files]}


core = tomllib.loads(get(f"{RAW}pydantic/pydantic-core/v{CORE}/Cargo.lock").decode())["package"]
std = tomllib.loads(get(f"{RAW}rust-lang/rust/{RUST}/library/Cargo.lock").decode())["package"]
crates = {(p["name"], p["version"]): p for p in core + [p for p in std if p["name"] in STD] if "checksum" in p and p["name"] not in NOT_LINKED}
with cf.ThreadPoolExecutor(8) as pool:
    rows = list(pool.map(fixed, FIXED)) + list(pool.map(crate, crates.values()))
none = [r for r in rows if not r["texts"]]
if none:
    raise SystemExit("全文が無い：" + "、".join(f"{r['name']} {r['version']}" for r in none))
OUT.mkdir(exist_ok=True)
(OUT / "upstream.json").write_text(json.dumps({"parts": rows, "texts": dict(sorted(texts.items()))}, ensure_ascii=False, indent=1) + "\n")
print(len(rows), "個、全文", len(texts), "種類、", (OUT / "upstream.json").stat().st_size // 1024, "KB")
