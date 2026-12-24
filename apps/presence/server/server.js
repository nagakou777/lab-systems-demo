// 在室管理の本体（Express）をブラウザの Worker の中で動かす橋渡し。
// 本体の server.js をそのまま読み込み、app.listen に渡された入口（handler）へ通信を渡す。
import "./trace.js";
import { trace } from "./trace.js";
import * as mysql from "./shims/mysql.js";
import * as http from "./shims/http.js";
import { schedules } from "./shims/small.js";
import fs from "./shims/fs.js";
import { seed } from "./seed.js";
import process from "process/browser.js";

const HOUR = 3600e3, MINUTE = 60e3;

// ---- 時計（進められる） ----
let ahead = 0;
const RealDate = Date;
class DemoDate extends RealDate {
  constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + ahead); }
  static now() { return RealDate.now() + ahead; }
}
globalThis.Date = DemoDate;

Object.assign(process.env, {
  TZ: "Asia/Tokyo", LAB_CONFIG_PATH: "/config/lab.example.json", WEBHOOK_URL: "https://webhook.example/hook", ADMIN_PASSWORD: "",
  LOG_RETENTION_MONTHS: "3", JST_OFFSET_HOURS: "9", STATUS_LOG_ARCHIVE_DIR: "/archive/status_logs", MONTHLY_ACHIEVEMENT_ARCHIVE_DIR: "/archive/monthly",
});
process.exit = () => {};
process.on ??= () => {};

let files, wasm, before, fresh = null;
const settle = (ms = 30) => new Promise((ok) => setTimeout(ok, ms));

export async function boot({ bundle, wasmUrl }) {
  files = bundle;
  wasm = wasmUrl;
  fs.mkdirSync("/app/public/sounds", { recursive: true });
  fs.mkdirSync("/config", { recursive: true });
  fs.mkdirSync("/archive", { recursive: true });
  for (const [name, body] of Object.entries(files.public)) fs.writeFileSync("/app/public/" + name, body);
  fs.writeFileSync("/config/lab.example.json", files.config);
  await reset();
}

export async function reset() {
  ahead = 0;
  if (!fresh) {   // 本体の起動。本体が表と実績の定義を足し終わった所を写しておき、「最初に戻す」はその写しから始める
    await mysql.open(wasm, files.init);
    require("app/server.js");
    await settle(150);
    fresh = mysql.keep();
  }
  mysql.restore(fresh);
  await seed(mysql.createPool(), Date.now());
  before = mysql.tables();
}

// ---- 記録 ----
function changes() {
  const after = mysql.tables(), out = [];
  for (const [table, rows] of Object.entries(after)) {
    const old = before[table] || {};
    for (const [id, row] of Object.entries(rows)) {
      if (!old[id]) out.push({ table, kind: "add", row, changed: [] });
      else {
        const changed = Object.keys(row).filter((k) => row[k] !== old[id][k]);
        if (changed.length) out.push({ table, kind: "update", row, changed, old: old[id] });
      }
    }
    for (const [id, row] of Object.entries(old)) if (!rows[id]) out.push({ table, kind: "delete", row, changed: [] });
  }
  before = after;
  return out;
}
async function recorded(work) {
  trace.start();
  const begin = performance.now();
  let value;
  try { value = await work(); } finally { var t = trace.stop(); }
  return [value, { ...t, changes: t.sql.some((s) => /^\s*(INSERT|UPDATE|DELETE)/i.test(s.sql)) ? changes() : [], files: [], ms: Math.round(performance.now() - begin) }];
}

let line = Promise.resolve();
const inTurn = (work) => { const r = line.then(work); line = r.catch(() => {}); return r; };   // 記録が混ざらないように1つずつ

// ---- 1つの通信 ----
const exchange = (method, url, headers, body) => new Promise((ok) => {
  const chunks = [];
  let head;
  const req = new http.IncomingMessage(method, url, { host: "demo", ...headers, ...(body?.length ? { "content-length": String(body.length) } : {}) }, body);
  const res = new http.ServerResponse(req, (status, h) => { head = { status, headers: { ...h } }; }, (c) => chunks.push(c));
  res.on("finish", () => ok({ ...head, body: Buffer.concat(chunks) }));
  http.handler(req, res);
});
const PASS = ["content-type", "accept"];
export const handle = ({ method, path, query, headers, body }) => inTurn(async () => {
  const pick = Object.fromEntries(Object.entries(headers).filter(([k]) => PASS.includes(k.toLowerCase())));
  const url = path + (query ? "?" + query : "");
  const [sent, record] = await recorded(() => exchange(method, url, pick, body ? Buffer.from(body) : null));
  const { "content-length": _, etag, "last-modified": __, "cache-control": ___, ...rest } = sent.headers;
  return { status: sent.status, headers: Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, String(v)])), body: sent.body, record: path.startsWith("/api/") ? record : null };
});

// 画面への「変わった」の知らせ（SSE）。つないだままにし、届いた分を listen へ渡す
export function stream(listen) {
  const req = new http.IncomingMessage("GET", "/api/events/stream", { host: "demo", accept: "text/event-stream" }, null);
  http.handler(req, new http.ServerResponse(req, () => {}, (c) => { const text = c.toString("utf8"); trace.event(text); listen(text); }));
}

// ---- 時計を進める：その間の1分ごとに、本体が cron に頼んだ仕事を、頼まれた時刻に動かす ----
const jst = (ms) => new RealDate(ms + 9 * HOUR);
const field = (rule, value) => rule === "*" || Number(rule) === value;
const due = (when, ms) => { const [m, h, day] = when.split(" "), d = jst(ms); return field(m, d.getUTCMinutes()) && field(h, d.getUTCHours()) && field(day, d.getUTCDate()); };
export const now = () => Date.now();
export const advance = (hour) => inTurn(async () => {   // 次の「日本時間 hour 時」まで
  const start = Date.now(), goal = jst(start);
  goal.setUTCHours(hour, 0, 5, 0);
  if (goal.getTime() <= start + 9 * HOUR) goal.setUTCDate(goal.getUTCDate() + 1);
  const end = goal.getTime() - 9 * HOUR, records = [];
  for (let t = Math.ceil(start / MINUTE) * MINUTE; t <= end; t += MINUTE) {
    for (const job of schedules.filter((s) => due(s.when, t))) {
      ahead = t + 1000 - RealDate.now();
      const [, record] = await recorded(async () => { await job.run(); await new Promise((ok) => queueMicrotask(ok)); });
      if (record.changes.length) records.push({ when: job.when, at: t, ...record });
    }
  }
  ahead = end - RealDate.now();
  return records;
});

export function source(file, at) {
  const f = globalThis.__functions.filter((x) => x.file === file && x.line <= at && at <= x.end).sort((a, b) => (a.end - a.line) - (b.end - b.line))[0];
  const lines = files.sources[file].split("\n"), first = f?.line || 1;
  return { file, first, code: lines.slice(first - 1, f?.end || lines.length).join("\n") };
}
