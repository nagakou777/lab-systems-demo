// コードのモード：通った関数・本物の SQL・変わった行・NAS・通知を、そのまま出す。
import { el, isWrite, isTx, isRead, wrote } from "./back.js";
import { app } from "./app.js";

const step = (id, title, sub, why, ...children) =>
  el("article", { class: "step", data: { part: id } }, el("h2", {}, title, el("b", {}, sub)), ...(why ? [el("p", { class: "why" }, why)] : []), ...children);
const table = (rows) => el("table", { class: "kv" }, ...rows.map((r) => el("tr", {}, ...r.map((c) => el("td", {}, c)))));
const fold = (label, ...children) => el("details", {}, el("summary", {}, label), ...children);

const KEYWORDS = /\b(SELECT|INSERT|INTO|VALUES|UPDATE|SET|DELETE|FROM|WHERE|AND|OR|ORDER BY|GROUP BY|LEFT JOIN|JOIN|ON|AS|IS|NOT|NULL|LIMIT|BEGIN|START TRANSACTION|COMMIT|ROLLBACK|IN|EXISTS|DESC|PRAGMA)\b/g;
function sqlText(sql) {
  const pre = el("pre");
  let last = 0;
  const text = sql.replace(/\n\s+/g, "\n  ");
  for (const m of text.matchAll(KEYWORDS)) {
    pre.append(text.slice(last, m.index), el("span", { class: "kw" }, m[0]));
    last = m.index + m[0].length;
  }
  pre.append(text.slice(last));
  return pre;
}
const pretty = (v) => {
  if (v === null) return "NULL";
  if (typeof v === "string" && /^[[{]/.test(v)) { try { return el("pre", {}, JSON.stringify(JSON.parse(v), null, 1)); } catch { /* そのまま */ } }
  return String(v);
};
const KIND = { add: "増えた行", update: "変わった行", delete: "消えた行" };
function changeBox(c) {
  const keys = c.kind === "update" ? c.changed : Object.keys(c.row);
  const rows = keys.map((k) => [k, c.kind === "update" ? el("span", {}, pretty(c.old[k]), " → ", pretty(c.row[k])) : pretty(c.row[k])]);
  const id = c.kind === "update" && c.row.id !== undefined ? ` id=${c.row.id}` : "";
  return el("div", { class: `row ${c.kind}` }, el("strong", {}, c.table + id), el("em", {}, KIND[c.kind]), table(rows));
}
const FILE_OP = { mkdir: "フォルダを作る", write: "ファイルを置く", remove: "消す" };

export function drawCode(r, showCode) {
  const codeLink = (file, line, text) => el("button", { class: "link", onclick: () => showCode(file, line) }, text);
  const sqlBox = (s) => isTx(s) ? el("div", { class: "sql tx" }, sqlText(s.sql))
    : el("div", { class: "sql" }, sqlText(s.sql), ...(s.at[0] ? [codeLink(s.at[0].file, s.at[0].line, `${s.at[0].file}:${s.at[0].line} ${s.at[0].func}`)] : []));
  const parts = [];
  const sent = r.form.filter(([k, v]) => v !== "" && k !== "form_token");
  const w = r.sql.filter(isWrite), reads = r.sql.filter(isRead);
  if (wrote(r)) {
    parts.push(el("p", { class: "sum" }, "この1回の操作で：", ...[["書き込みの SQL", w.length], ["変わった行", r.changes.length], ["NAS", r.files.length], ["通知", r.notices.length]].filter(([k, n]) => k !== "NAS" || n)
      .map(([k, n]) => el("span", {}, k, " ", el("b", {}, n)))));
  }
  parts.push(step("sent", "1 送った内容", `${r.method} ${r.path}`, "",
    ...(sent.length ? [table(sent.slice(0, 4)), ...(sent.length > 4 ? [fold(`残り ${sent.length - 4} 項目`, table(sent.slice(4)))] : [])]
      : [el("p", { class: "empty" }, r.method === "時計" ? "人は何も送っていません。決まった時刻に、サーバーが自分で動きました。" : r.query ? decodeURIComponent(r.query) : "送った値はありません（画面を開いただけ）。")])));

  const calls = r.calls.filter((c) => !app.noise.test(c.file));
  const list = (cs) => el("ul", { class: "calls" }, ...cs.map((c) => el("li", {}, codeLink(c.file, c.line, c.func), el("span", {}, `${c.file}:${c.line}${c.count > 1 ? `　×${c.count}` : ""}`))));
  const checks = calls.filter((c) => app.checks.test(c.file));
  parts.push(step("calls", "2 通った関数", `${calls.length} 個・${r.ms} ミリ秒`, "名前を押すと、本物のコードが出ます。",
    list(calls.filter((c) => app.main.test(c.file)).slice(0, 7)), fold("ほかの関数も全部見る（呼ばれた順）", list(calls))));
  if (r.method !== "GET" && checks.length) {
    parts.push(step("checks", "決まりの確認をした関数", `${checks.length} 個`, "", ...(r.stopped ? [el("ul", { class: "reasons" }, ...r.stopped.reasons.map((t) => el("li", {}, t)))] : []),
      list(checks.slice(0, 6)), ...(checks.length > 6 ? [fold(`残り ${checks.length - 6} 個`, list(checks.slice(6)))] : [])));
  }
  if (w.length) {
    const used = r.sql.filter((s) => isWrite(s) || isTx(s));
    parts.push(step("sql", "3 書き込んだ SQL", `${w.length} 件`, app.transaction, ...used.map(sqlBox), fold(`読むだけの SQL ${reads.length} 件`, ...reads.map(sqlBox))));
  } else {
    parts.push(step("sql", "3 SQL", `読むだけ ${reads.length} 件`, "", ...reads.slice(0, 3).map(sqlBox), ...(reads.length > 3 ? [fold(`残り ${reads.length - 3} 件`, ...reads.slice(3).map(sqlBox))] : [])));
  }
  if (r.changes.length) parts.push(step("changes", "4 データベースの変化", `${r.changes.length} 行`, "", ...r.changes.map(changeBox)));
  if (r.files.length) parts.push(step("files", "5 ファイル置き場（NAS）", `${r.files.length} 件`, "同じ名前があっても上書きせず、番号を付けて新しく置きます。", table(r.files.map((f) => [FILE_OP[f.op], f.path + (f.op === "write" ? `（${f.size.toLocaleString()} バイト）` : "")]))));
  if (r.notices.length) {
    parts.push(step("notices", `6 ${app.noticeTitle}`, `${r.notices.length} 件`, app.noticeWhy,
      ...r.notices.map((n) => el("div", { class: "notice" }, el("pre", {}, app.noticeText(n)), fold("送る JSON", el("pre", {}, JSON.stringify(n, null, 2)))))));
  }
  if (r.events?.length) parts.push(step("events", "開いている画面への知らせ（SSE）", `${r.events.length} 件`, "画面が何度も聞きに来なくても、変わったときだけサーバーから送ります。", ...r.events.map((t) => el("div", { class: "sql" }, el("pre", {}, t.trim())))));
  if (r.status) parts.push(step("reply", "返した内容", `${r.status}${r.location ? ` → ${r.location}` : ""}`, "", el("p", { class: "why" }, `${r.kind || "本文なし"}・${(r.bytes / 1024).toFixed(1)} KB`)));
  return parts;
}
