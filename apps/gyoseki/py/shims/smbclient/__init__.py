"""smbclient（NAS と SMB で話す本物の部品）の代わり。デモだけで使う。

本体の core/nas.py はそのまま動かし、その下の通信だけをブラウザの中の仮のフォルダ（/nas）に置き換える。
core/nas.py が使う関数だけを用意した。したことは EVENTS に残し、画面の右側（裏側）に出す。
"""
import os
import re
import shutil

ROOT = "/nas"
EVENTS = []   # [{"op": "mkdir"|"write"|"remove", "path": UNC, "size": バイト数}]


def _local(unc):
    parts = [p for p in re.split(r"[\\/]+", unc) if p]
    if any(p in (".", "..") for p in parts):
        raise OSError("bad path")
    return os.path.join(ROOT, *parts)


def reset():
    shutil.rmtree(ROOT, ignore_errors=True)
    os.makedirs(ROOT)
    EVENTS.clear()


def reset_connection_cache(**_):
    pass


def scandir(unc, **_):
    return os.scandir(_local(unc))


def makedirs(unc, exist_ok=False, **_):
    path = _local(unc)
    if not os.path.isdir(path):
        EVENTS.append({"op": "mkdir", "path": unc, "size": 0})
    os.makedirs(path, exist_ok=exist_ok)


def remove(unc, **_):
    os.remove(_local(unc))
    EVENTS.append({"op": "remove", "path": unc, "size": 0})


class _Written:
    """書き終わった（close した）ときに、大きさを EVENTS に残すファイル。"""

    def __init__(self, unc, f):
        self._unc, self._f = unc, f

    def write(self, data):
        return self._f.write(data)

    def close(self):
        if not self._f.closed:
            size = self._f.tell()
            self._f.close()
            EVENTS.append({"op": "write", "path": self._unc, "size": size})

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()


def open_file(unc, mode="r", **_):
    f = open(_local(unc), mode)
    return _Written(unc, f) if set(mode) & set("wxa") else f
