// mysql2/promise の代わり。本体が出した MySQL の文を、ブラウザの中の SQLite（sql.js）に合わせて直してから動かす。
// 画面の「コード」に出すのは、直す前の本物の文（shown）。方言を足すときは toSqlite か FUNCTIONS に足す。
import initSqlJs from "sql.js/dist/sql-wasm.js";
import SqlString from "sqlstring";
import { trace } from "../trace.js";

let db;
const pad = (n, w = 2) => String(n).padStart(w, "0");
const text = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const parse = (s) => { const m = /^(\d+)-(\d+)-(\d+)(?:[ T](\d+):(\d+):(\d+))?/.exec(s); return m && new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)); };
const DATETIME = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/;

const SECONDS = { SECOND: 1, MINUTE: 60, HOUR: 3600, DAY: 86400 };
const add = (at, n, unit) => {
  const d = parse(at);
  if (!d) return null;
  if (unit === "MONTH") d.setMonth(d.getMonth() + n); else d.setTime(d.getTime() + n * SECONDS[unit] * 1000);
  return text(d);
};
const FUNCTIONS = {
  NOW: () => new Date(Date.now()).toISOString().slice(0, 19).replace("T", " "),   // 本物の DB コンテナの時計は UTC（本体の publicService.js の説明）
  DATABASE: () => "lab_status",
  GET_LOCK: (_name, _wait) => 1,       // 1つずつ順に動かすので、いつも取れる
  RELEASE_LOCK: (_name) => 1,
  DATE_ADD: (at, n, unit) => add(at, n, unit),
  DATE_SUB: (at, n, unit) => add(at, -n, unit),
  TIMESTAMPDIFF: (unit, a, b) => (a && b ? Math.trunc((parse(b) - parse(a)) / 1000 / SECONDS[unit]) : null),
  DATE_FORMAT: (at, f) => { const d = parse(at); return d && f.replace("%Y", d.getFullYear()).replace("%m", pad(d.getMonth() + 1)).replace("%d", pad(d.getDate())); },
  STR_TO_DATE: (s, _f) => s,
  LPAD: (s, n, c) => String(s).padStart(n, c),
};

const literal = (v) => {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "number") return String(v);
  if (v instanceof Date) return `'${text(new Date(Math.round(v.getTime() / 1000) * 1000))}'`;   // DATETIME は秒に丸める（MySQL と同じ）
  if (Array.isArray(v)) return v.map((x) => (Array.isArray(x) ? `(${literal(x)})` : literal(x))).join(", ");
  return `'${String(v).replace(/'/g, "''")}'`;
};

function toSqlite(sql) {
  let s = sql
    .replace(/\s+FOR UPDATE(\s+SKIP LOCKED)?/gi, "")
    .replace(/INSERT IGNORE INTO/gi, "INSERT OR IGNORE INTO")
    .replace(/INTERVAL\s+(-?\w+)\s+(SECOND|MINUTE|HOUR|DAY|MONTH)/gi, "$1, '$2'")
    .replace(/TIMESTAMPDIFF\(\s*(\w+)/gi, "TIMESTAMPDIFF('$1'")
    .replace(/information_schema\.(COLUMNS|STATISTICS)/gi, "schema_$1");
  const dup = s.search(/ON DUPLICATE KEY UPDATE/i);
  if (dup >= 0) s = s.slice(0, dup) + s.slice(dup).replace(/ON DUPLICATE KEY UPDATE/i, "ON CONFLICT DO UPDATE SET").replace(/VALUES\((\w+)\)/gi, "excluded.$1");
  if (/^\s*CREATE TABLE/i.test(s)) {
    s = s.replace(/\b(BIG)?INT AUTO_INCREMENT PRIMARY KEY/gi, "INTEGER PRIMARY KEY AUTOINCREMENT")
      .replace(/ENUM\([^)]*\)/gi, "TEXT").replace(/TINYINT UNSIGNED/gi, "INTEGER")
      .replace(/,\s*INDEX \w+ \([^)]*\)/gi, "").replace(/UNIQUE KEY \w+/gi, "UNIQUE");
  }
  return s;
}

function run(sql, values = []) {
  let i = 0;
  const shown = SqlString.format(sql, values, false, "local").trim();
  const real = toSqlite(values.length ? sql.replace(/\?/g, () => literal(values[i++])) : sql);
  trace.sql(shown);
  if (/^\s*(SELECT|WITH)/i.test(real)) {
    const st = db.prepare(real), rows = [];
    try {
      while (st.step()) {
        const row = st.getAsObject();
        for (const k in row) if (typeof row[k] === "string" && DATETIME.test(row[k])) row[k] = parse(row[k]);
        rows.push(row);
      }
    } finally { st.free(); }
    return [rows, []];
  }
  db.run(real);
  return [{ affectedRows: db.getRowsModified(), insertId: db.exec("SELECT last_insert_rowid()")[0].values[0][0] }, undefined];
}

// 本物は最大10本のつながりを持つ。ここは1つの DB なので、取引（トランザクション）も1つだけ開く
let depth = 0;
const connection = () => {
  let open = false;
  const close = (word) => { if (!open) return; open = false; trace.sql(word); if (--depth === 0) db.run(word); };
  return {
    query: async (sql, values) => run(sql, values), execute: async (sql, values) => run(sql, values),
    beginTransaction: async () => { close("COMMIT"); open = true; trace.sql("START TRANSACTION"); if (depth++ === 0) db.run("BEGIN"); },
    commit: async () => close("COMMIT"), rollback: async () => close("ROLLBACK"), release() {}, end: async () => {}, ping: async () => {},
  };
};
export const createPool = () => ({ query: async (sql, values) => run(sql, values), execute: async (sql, values) => run(sql, values), getConnection: async () => connection(), end: async () => {} });
export default { createPool };

// ---- デモの側が使う ----
let SQL;
const VIEWS = [   // information_schema の代わり
  `CREATE TEMP VIEW schema_COLUMNS AS SELECT 'lab_status' TABLE_SCHEMA, m.name TABLE_NAME, c.name COLUMN_NAME FROM main.sqlite_master m, pragma_table_info(m.name) c WHERE m.type='table'`,
  `CREATE TEMP VIEW schema_STATISTICS AS SELECT 'lab_status' TABLE_SCHEMA, m.name TABLE_NAME, c.name COLUMN_NAME, 1 - l."unique" NON_UNIQUE FROM main.sqlite_master m, pragma_index_list(m.name) l, pragma_index_info(l.name) c WHERE m.type='table'`,
];
function use(database) {
  db?.close();
  db = database;
  depth = 0;
  for (const [name, f] of Object.entries(FUNCTIONS)) db.create_function(name, f);
  db.run("PRAGMA foreign_keys = ON");
  VIEWS.forEach((v) => db.run(v));
}
export const keep = () => db.export();                       // 今の DB の写し
export const restore = (copy) => use(new SQL.Database(copy));
export async function open(wasmUrl, initSql) {
  if (!SQL) {   // 自分で読んで渡す（sql.js に読ませると、読めなかったときに何も言わずに待ち続ける）
    const r = await fetch(wasmUrl);
    if (!r.ok) throw new Error(`sql-wasm.wasm: ${r.status}`);
    SQL = await initSqlJs({ wasmBinary: await r.arrayBuffer() });
  }
  use(new SQL.Database());
  for (const s of initSql.split(/;\s*(?:\n|$)/)) if (s.trim()) db.run(toSqlite(s));
}
export function tables() {   // 全部の表の中身 {表: {id: 行}}（操作の前と後を比べる）
  const out = {};
  for (const [name] of db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")[0].values) {
    out[name] = {};
    const st = db.prepare(`SELECT * FROM ${name}`);
    while (st.step()) { const r = st.getAsObject(); out[name][r.id] = r; }
    st.free();
  }
  return out;
}
