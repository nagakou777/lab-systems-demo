"""PDF を作る部品（WeasyPrint）の代わり。C の部品（Pango）が要るので、ブラウザの中では動かせない。"""
from fastapi import HTTPException


class HTML:
    def __init__(self, *_, **__):
        pass

    def write_pdf(self, *_, **__):
        raise HTTPException(501, "デモでは PDF を作れません（本物は、サーバーの WeasyPrint で作ります）。")
