"""本物の業績報告システム（/app/web）を、ブラウザの中の Python で動かす橋渡し。

本体のコードは1文字も変えない。本体が触る「外」だけを、本体を読み込む前にここで差し替える：
    スレッド      … ブラウザの Python にはスレッドが無い。その場で動かす（_inline_threads）。見回りの繰り返しは動かさない
    NAS（SMB）    … shims/smbclient（仮のフォルダ）
    Teams への通知 … 送らずに中身を取っておく（_fake_urlopen）
裏側の記録（trace）も、本体に手を入れずに外から見る：
    通った関数 … sys.monitoring（Python が関数に入るたびに知らせる）
    SQL       … sqlite3 の set_trace_callback（SQLite が実際に実行した文）
    変わった行 … 操作の前と後で、全部の表を比べる
"""
import asyncio
import functools
import io
import json
import os
import re
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.request
from http.cookies import SimpleCookie

APP = "/app/web"
DATA = "/data"
WEBHOOK = "https://teams.example/webhook"
os.environ.update({
    "DB_PATH": f"{DATA}/gyoseki.sqlite3", "ERROR_LOG_PATH": f"{DATA}/errors.jsonl", "LAB_SETTINGS": "/app/lab.example.json",
    "NAS_SMB_HOST": "nas.example", "NAS_SMB_SHARE": "share", "NAS_SMB_BASE_PATH": "gyoseki",
    "NAS_SMB_USER": "demo", "NAS_SMB_PASSWORD": "demo", "TEAMS_WEBHOOK_URL": WEBHOOK,
})
sys.path[:0] = [APP, "/app/shims"]
os.makedirs(DATA, exist_ok=True)
os.chdir(APP)   # 本体は templates/・static/ を今のフォルダから読む

import smbclient  # noqa: E402  （shims の仮のもの）

_trace = None    # 今の操作の記録。None なら記録しない
_lock = asyncio.Lock()
_cookies = {}    # Service Worker が作った返事の Set-Cookie はブラウザが捨てるので、ここで持つ


# ---- 外との境目の差し替え ----

LOOPS = {"backup_loop", "reminder_loop"}   # 終わらない見回り


def _inline_threads():
    import anyio.to_thread

    class InlineThread:
        def __init__(self, target=None, args=(), kwargs=None, **_):
            self._run = lambda: target(*args, **(kwargs or {}))
            self._name = getattr(target, "__name__", "")

        def start(self):
            if self._name not in LOOPS:
                self._run()

        def join(self, *_):
            pass

    async def run_sync(func, *args, **_):
        if isinstance(func, functools.partial) and func.func is asyncio.run:   # core/in_thread.py：別のスレッドの新しいループ → そのまま待つ
            return await func.args[0]
        return func(*args)

    threading.Thread = InlineThread
    anyio.to_thread.run_sync = run_sync


class _Reply(io.BytesIO):
    status = 200


def _fake_urlopen(req, *_, **__):
    url = req.full_url if isinstance(req, urllib.request.Request) else req
    if url == WEBHOOK:
        if _trace is not None:
            _trace["notices"].append(json.loads(req.data))
        return _Reply(b"1")
    raise urllib.error.URLError("デモでは、外のサイトに問い合わせません")


# ---- 裏側の記録 ----

def _in_app(filename):
    return filename.startswith(APP + "/")


def _on_call(code, _offset):
    if not _in_app(code.co_filename):
        return sys.monitoring.DISABLE
    if _trace is None or code.co_name.startswith("<"):
        return None
    key = (code.co_filename[len(APP) + 1:], code.co_firstlineno, code.co_qualname)
    _trace["calls"][key] = _trace["calls"].get(key, 0) + 1
    return None


def _on_sql(sql):
    if _trace is None:
        return
    frame, places = sys._getframe(1), []
    while frame and len(places) < 6:
        name = frame.f_code.co_filename
        if _in_app(name) and not frame.f_code.co_name.startswith("<"):
            places.append({"file": name[len(APP) + 1:], "line": frame.f_lineno, "func": frame.f_code.co_qualname})
        frame = frame.f_back
    _trace["sql"].append({"sql": sql, "at": places})


def _watch():
    real = sqlite3.connect

    def connect(*args, **kwargs):
        conn = real(*args, **kwargs)
        conn.set_trace_callback(_on_sql)
        return conn

    sqlite3.connect = connect
    mon = sys.monitoring
    mon.use_tool_id(mon.PROFILER_ID, "demo")
    mon.register_callback(mon.PROFILER_ID, mon.events.PY_START, _on_call)
    mon.set_events(mon.PROFILER_ID, mon.events.PY_START)
    return real


def _rows():
    """全部の表の中身 {表: {rowid: {列: 値}}}。"""
    conn = _connect(os.environ["DB_PATH"])
    conn.row_factory = sqlite3.Row
    try:
        tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
        return {t: {r["_rid"]: {k: r[k] for k in r.keys() if k != "_rid"}
                    for r in conn.execute(f'SELECT rowid AS _rid, * FROM "{t}"')} for t in tables}
    finally:
        conn.close()


def _changes(before, after):
    out = []
    for table, rows in after.items():
        old = before.get(table, {})
        for rid, row in rows.items():
            if rid not in old:
                out.append({"table": table, "kind": "add", "row": row, "changed": []})
            elif old[rid] != row:
                out.append({"table": table, "kind": "update", "row": row,
                            "changed": [k for k in row if row[k] != old[rid].get(k)], "old": old[rid]})
        out += [{"table": table, "kind": "delete", "row": row, "changed": []} for rid, row in old.items() if rid not in rows]
    return out


# ---- 起動 ----

_inline_threads()
urllib.request.urlopen = _fake_urlopen
_connect = _watch()

import main  # noqa: E402  本物の main.py
import seed  # noqa: E402
from core import db  # noqa: E402

_state = {}


def reset():
    """最初に戻す：DB と仮の NAS を作り直し、架空のデータを入れる。"""
    for name in os.listdir(DATA):
        os.remove(os.path.join(DATA, name))
    smbclient.reset()
    _cookies.clear()
    db.init()
    seed.fill()
    smbclient.EVENTS.clear()
    _state["rows"] = _rows()


# ---- 1つの通信を本物のアプリに渡す（ASGI） ----

# 本体は「/report」のように / から始まる道を書く。デモは /…/app/<番号>/ の下で動くので、返事の中の道に前を付ける
_QUOTED = re.compile(r"""(["'`])/(?=[a-z])""")                                    # "/report"（属性・JS の文字）
_ATTR = re.compile(r"""((?:href|action|formaction|src)=["'])/(?=["'?#])""")        # href="/"、href="/?lang=en"
_FULL = re.compile(r"""((?:href|action|src)=["'])http://demo/""")                  # url_for が作る、サーバーの名前から始まる道
_REWRITE = ("text/html", "javascript", "application/json")


def _add_prefix(body, kind, prefix):
    if not any(k in kind for k in _REWRITE):
        return body
    text = body.decode("utf-8")
    text = _QUOTED.sub(lambda m: m[1] + prefix + "/", text)   # 先にする（後の2つが付けた前に、もう一度付けないように）
    text = _ATTR.sub(lambda m: m[1] + prefix + "/", text)
    return _FULL.sub(lambda m: m[1] + prefix + "/", text).encode("utf-8")


async def _asgi(method, path, query, headers, body):
    sent = {"status": 500, "headers": [], "body": bytearray()}
    done, asked = asyncio.Event(), []

    async def receive():
        if asked:
            await done.wait()   # 本文の後は、返事が終わるまで「切れた」と言わない
            return {"type": "http.disconnect"}
        asked.append(1)
        return {"type": "http.request", "body": body, "more_body": False}

    async def send(message):
        if message["type"] == "http.response.start":
            sent["status"], sent["headers"] = message["status"], message["headers"]
        elif message["type"] == "http.response.body":
            sent["body"] += message.get("body", b"")
            if not message.get("more_body"):
                done.set()

    scope = {"type": "http", "asgi": {"version": "3.0", "spec_version": "2.3"}, "http_version": "1.1", "method": method,
             "scheme": "http", "path": path, "raw_path": path.encode(), "query_string": query.encode(), "root_path": "",
             "headers": headers, "client": ("127.0.0.1", 1), "server": ("demo", 80), "state": {}}
    try:
        await main.app(scope, receive, send)
    except Exception as err:   # 本体のエラー画面は送り終わっている。Starlette が最後にもう一度投げる分
        import traceback
        traceback.print_exc()
    finally:
        done.set()
    return sent


def to_bytes(buffer):
    return buffer.to_bytes()


async def handle(method, path, query, headers, body, prefix):
    """返事と裏側の記録を返す。headers は {名前: 値}。"""
    global _trace
    async with _lock:   # 記録が混ざらないように1つずつ
        head = [(k.lower().encode("latin-1"), v.encode("latin-1")) for k, v in headers.items()
                if k.lower() in ("content-type", "accept", "accept-language", "x-requested-with", "range")]
        head += [(b"host", b"demo"), (b"content-length", str(len(body)).encode())]
        if _cookies:
            head.append((b"cookie", "; ".join(f"{k}={v}" for k, v in _cookies.items()).encode("latin-1")))
        static = path.startswith("/static/")
        smbclient.EVENTS.clear()
        _trace = None if static else {"calls": {}, "sql": [], "notices": []}
        start = time.perf_counter()
        try:
            sent = await _asgi(method, path, query, head, body)
        finally:
            took, trace, _trace = time.perf_counter() - start, _trace, None
        out_headers = {}
        for k, v in sent["headers"]:
            k, v = k.decode("latin-1").lower(), v.decode("latin-1")
            if k == "set-cookie":
                for name, morsel in SimpleCookie(v).items():
                    if morsel["max-age"] == "0" or not morsel.value:
                        _cookies.pop(name, None)
                    else:
                        _cookies[name] = morsel.value
            elif k == "location":
                v = re.sub(r"^https?://demo(?=/|$)", "", v)
                out_headers[k] = prefix + v if v.startswith("/") else v
            elif k != "content-length":
                out_headers[k] = v
        kind = out_headers.get("content-type", "")
        page = _add_prefix(bytes(sent["body"]), kind, prefix)
        record = None
        if trace is not None:
            changes = []
            if any(re.match(r"\s*(INSERT|UPDATE|DELETE|REPLACE)", s["sql"], re.I) for s in trace["sql"]):
                rows = _rows()
                changes, _state["rows"] = _changes(_state["rows"], rows), rows
            record = {"calls": [{"file": f, "line": n, "func": q, "count": c} for (f, n, q), c in trace["calls"].items()],
                      "sql": trace["sql"], "changes": changes, "files": list(smbclient.EVENTS),
                      "notices": trace["notices"], "ms": round(took * 1000)}
        return {"status": sent["status"], "headers": out_headers, "body": page,
                "record": json.dumps(record, ensure_ascii=False, default=str)}


def source(file, line):
    """関数のコード（その関数の始めから終わりまで）。画面で見せる。"""
    import ast
    root = os.path.realpath(APP)
    path = os.path.realpath(os.path.join(APP, file))
    if not path.startswith(root + "/"):
        raise ValueError(file)
    with open(path, encoding="utf-8") as f:
        text = f.read()
    best = (1, len(text.splitlines()))
    for node in ast.walk(ast.parse(text)):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            first = min([node.lineno] + [d.lineno for d in node.decorator_list])
            if first <= line <= node.end_lineno and node.end_lineno - first < best[1] - best[0]:
                best = (first, node.end_lineno)
    return json.dumps({"file": file, "first": best[0], "code": "\n".join(text.splitlines()[best[0] - 1:best[1]])}, ensure_ascii=False)


reset()
