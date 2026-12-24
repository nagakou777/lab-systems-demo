"""デモの架空のデータ。人・業績・題目はすべて架空（実在の人の名前を足さない）。

年は見た日の年度に合わせて作る（いつ見ても「在籍中」「今年度」になるように）。
"""
import json

from core import db, nas
from features import research_data
from rules import fields

FOLDERS = {"folder_research": "研究データ", "folder_photos": "活動写真", "folder_backups": "バックアップ", "folder_documents": "資料"}
# (氏名, 英語, 何年前に入ったか, 職位, 班)
MEMBERS = [
    ("見本 一郎", "Ichiro Mihon", 12, "准教授", ""),
    ("例田 花子", "Hanako Reida", 4, "D", "A班"),
    ("試験 健", "Ken Shiken", 2, "M2", "A班"),
    ("仮名 太郎", "Taro Kamei", 1, "M1", "A班"),
    ("架空 美咲", "Misaki Kakuu", 0, "B4", "A班"),
]


def _conference(part, year, **more):
    for list_name in ("domestic_conferences", "intl_conferences"):
        for name, code in db.choice_codes(list_name):
            if part in name:
                return {"conference": name.replace("[西暦]", str(year)), "conference_code": code, **more}
    raise LookupError(part)


def _reports(fy):
    return [
        ("例田 花子", "B", "A Simple Method for Sensor Placement", f"{fy}-08-05",
         {"authors": "Hanako Reida, Ichiro Mihon", "presentation_type": "口頭",
          **_conference("(IEC)", fy, held_in="海外", city="Dallas", period_start=f"{fy}-08-03", period_end=f"{fy}-08-07")}),
        ("試験 健", "C", "測定の時間を短くする手順の検討", f"{fy}-09-24",
         {"authors": "試験 健, 見本 一郎", "session": "B-4-12",
          **_conference("全国大会", fy, held_in="国内", city="見本市", period_start=f"{fy}-09-23", period_end=f"{fy}-09-25")}),
        ("仮名 太郎", "I", "測定系の校正", f"{fy}-05-20", {"event": "研究室の発表"}),
    ]


def fill():
    fy = db.current_fy()
    for key, sub in FOLDERS.items():
        nas.save_dir(sub)
        db.set_setting(key, sub)
    ids = {}
    with db.connect() as conn:
        for name, en, ago, _position, _team in MEMBERS:
            ids[name] = conn.execute("INSERT INTO members (name, name_en, joined_year) VALUES (?, ?, ?)",
                                     (name, en, f"{fy - ago}年度")).lastrowid
    for name, _en, _ago, position, team in MEMBERS:
        db.add_term(ids[name], f"{fy}-04-01", position, team, "在籍中")
        research_data.ensure_member(db.member(ids[name]))
    now = db.now()
    for name, category, title, day, data in _reports(fy):
        d = {fields.TITLE_KEY[category]: title, fields.DATE_KEY[category]: day, **data}
        if "authors" in d:   # フォームで入れたときと同じ形（直す画面が読む）
            en = {e: n for n, e, *_ in MEMBERS}
            d["authors_lang"] = "en" if d["authors"].isascii() else "ja"
            d["authors_list"] = [{"member": ids[en.get(a, a)], "name": a, "aff": ""} for a in d["authors"].split(", ")]
        with db.connect() as conn:
            rid = conn.execute(
                "INSERT INTO reports (member_name, category, went_on_trip, title, event_date, data, created_at, updated_at)"
                " VALUES (?, ?, 0, ?, ?, ?, ?, ?)",
                (name, category, title, day, json.dumps(d, ensure_ascii=False), now, now)).lastrowid
        research_data.ensure_report_dir(db.report(rid), d, db.member(ids[name]))
