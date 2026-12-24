// デモのページ（業績報告・在室管理で共通）：サーバー役の Worker を起動し、左に本物の画面、右に裏側を出す。
import { openFrame } from "./frame.js";
import { app, until } from "./app.js";
import { el, wrote } from "./back.js";
import { drawCode } from "./code.js";
import { drawEasy } from "./easy.js";
import { Quit, startGuide } from "./guide.js";

const $ = (id) => document.getElementById(id);
if (app.wide) document.body.classList.add("wide");   // スマホ用の作りでない画面は、スマホの幅では縮めて出す
const sid = Math.random().toString(36).slice(2, 8);
const params = new URLSearchParams(location.search);

// ---- Worker との受け渡し ----
const worker = new Worker("./worker.js", { type: "module" });
const waiting = new Map();
let count = 0, startUp;
const started = new Promise((ok, ng) => { startUp = { ok, ng }; });
const times = {};
const live = new EventTarget();   // サーバーからの知らせ（在室管理の「変わった」。画面の EventSource に渡す）
worker.onerror = (e) => startUp.ng(new Error(e.message || "Worker を起動できません"));
worker.onmessage = ({ data }) => {
  if (data.type === "stage") { times[data.stage] = data.at; bootStep(data.stage); if (data.stage === "ready") startUp.ok(data); }
  else if (data.type === "event") live.dispatchEvent(new CustomEvent("text", { detail: data.text }));
  else if (data.type === "failed") startUp.ng(new Error(data.error));
  else {
    const { ok, ng } = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) ng(new Error(data.error)); else ok(data.result);
  }
};
function call(job, args = {}, transfer = []) {
  return new Promise((ok, ng) => { waiting.set(++count, { ok, ng }); worker.postMessage({ ...args, job, id: count }, transfer); });
}

function bootStep(stage) {
  const steps = [...$("boot-steps").children];
  const now = steps.findIndex((li) => li.dataset.step === stage);
  steps.forEach((li, i) => { li.className = now < 0 || i < now ? "done" : i === now ? "now" : ""; });
}

// ---- 知らせ（できた・止まった）。黙って止まらない ----
function tell(kind, title, lines = [], ...buttons) {
  const box = $("tell");
  box.className = kind;
  box.replaceChildren(el("div", {}, el("strong", {}, title), ...lines.map((t) => el("p", {}, t))),
    ...(kind === "guide" ? buttons : [...buttons, el("button", { class: "quiet", onclick: hush }, "閉じる")]));
  box.hidden = false;
}
const hush = () => { $("tell").hidden = true; };
const trouble = (err) => { console.error(err); tell("stop", "うまくいきませんでした", [err?.message || String(err), "「最初に戻す」を押すか、ページを読み込み直すと、やり直せます。"]); };
const inFrame = (message) => tell("stop", "左の画面の中でエラーが起きました", [message, "このまま進めると、うまく動かないことがあります。「最初に戻す」でやり直せます。"]);
addEventListener("error", (e) => trouble(e.error || e.message));
addEventListener("unhandledrejection", (e) => trouble(e.reason));

// ---- 左の画面の通信をサーバー役に渡し、記録を残す ----
const KEEP = 30;   // 残す操作の数。古い物から捨てる（たまって重くならないように）
const records = [];
let frame, now = null, waiters = [];
let guide = null;   // 場面を進めている間だけ。その間は、右の裏側と知らせを勝手に切り替えない
const nextRecord = () => new Promise((ok) => waiters.push(ok));
async function ask({ method, path, query, headers, body, page }) {
  const form = body?.byteLength ? await readForm(body, headers["content-type"]) : [];
  let r;
  try {
    r = await call("request", { method, path, query, headers, body, prefix: frame.base });
  } catch (err) {
    trouble(err);
    return { status: 500, headers: { "content-type": "text/plain; charset=utf-8" }, body: new TextEncoder().encode(String(err)).buffer };
  }
  if (page) { $("address").textContent = path + (query ? "?" + query : ""); if (method === "GET" && !guide) hush(); }
  if (r.record) {
    const record = { method, path, query, form, page, status: r.status, location: (r.headers.location || "").replace(frame.base, ""),
      kind: r.headers["content-type"] || "", bytes: r.body.byteLength, ...r.record };
    record.stopped = app.stopOf(record, r.body);
    remember(record);
  }
  return { status: r.status, headers: r.headers, body: r.body };
}
async function readForm(body, type) {
  try {
    if (type.includes("json")) return Object.entries(JSON.parse(new TextDecoder().decode(body))).map(([k, v]) => [k, String(v)]);
    const data = await new Response(body, { headers: { "content-type": type } }).formData();
    return [...data].map(([k, v]) => [k, typeof v === "string" ? v : v.name ? `${v.name}（${v.size.toLocaleString()} バイト）` : ""]);
  } catch { return []; }
}
function remember(r) {
  records.push(r);
  if (records.length > KEEP) records.shift();
  r.when = performance.now();
  // 書き込みがあった操作を優先して出す。その後の画面の読み込み（転送先など）では切り替えない
  const keep = now && wrote(now) && !wrote(r) && r.when - now.when < 1500;
  if ((r.page || wrote(r) || r.stopped) && !keep && !guide) now = r;
  if (r.stopped && !guide) tell("stop", `${app.nameOf(r)}：止まりました`, r.stopped.reasons, seeBack());
  drawPick();
  if (now === r) draw();
  if ((wrote(r) || r.stopped) && document.body.dataset.tab === "app" && !guide) $("badge").hidden = false;
  const list = waiters;
  waiters = [];
  list.forEach((ok) => ok(r));
}
function drawPick() {
  $("pick").replaceChildren(...records.map((r, i) => new Option(
    `${app.nameOf(r)}${r.stopped ? "（止まった）" : ""}　${r.clock ? r.clock : `${r.method} ${r.path}`}`, i, false, r === now)).reverse());
}
$("pick").onchange = () => { now = records[+$("pick").value]; draw(); };

// ---- 右：裏側。2つの見せ方を切り替える ----
let mode = "easy";
function draw() {
  document.querySelectorAll("[data-mode]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.mode === mode));
  if (!now) return;
  $("detail").className = mode;
  $("detail").replaceChildren(...(now.why ? [el("aside", { class: "whybox" }, el("b", {}, "なぜこの作りか"), now.why)] : []), el("div", {}, ...(mode === "easy" ? drawEasy(now, openPart) : drawCode(now, showCode))));
  $("detail").scrollTop = 0;
}
function openPart(part) {   // やさしいモードの1段 → コードのモードの同じ所
  mode = "code";
  draw();
  const at = $("detail").querySelector(`[data-part="${part}"]`) || $("detail").querySelector(".step");
  at.scrollIntoView({ block: "start" });
  at.classList.add("here");
}
document.querySelectorAll("[data-mode]").forEach((b) => { b.onclick = () => { mode = b.dataset.mode; draw(); }; });
const seeBack = () => el("button", { class: "see", onclick: () => { hush(); tab("back"); } }, "裏側を見る");
function tab(to) { document.body.dataset.tab = to; if (to === "back") $("badge").hidden = true; }

async function showCode(file, line) {
  const src = await call("source", { file, line });
  $("code-name").textContent = `${src.file}（${src.first} 行目から）`;
  $("code-body").replaceChildren(...src.code.split("\n").map((t, i) => {
    const n = src.first + i;
    return el("div", { class: n === line ? "hit" : "" }, el("i", {}, String(n).padStart(4) + "  "), t || " ");
  }));
  $("code").showModal();
  $("code-body").querySelector(".hit")?.scrollIntoView({ block: "center" });
}

// ---- 上のボタン ----
const doc = () => $("frame").contentDocument;
const buttons = ["sample", "fill", "reset", "scene"];
async function busy(work) {   // 動いている間は、もう一度押せなくする
  buttons.forEach((b) => { if ($(b)) $(b).disabled = true; });
  hush();
  try { await work(); } catch (err) { trouble(err); } finally { buttons.forEach((b) => { if ($(b)) $(b).disabled = false; }); }
}
const ctx = { get frame() { return frame; }, doc, next: nextRecord, call, remember, step: (...args) => guide.step(...args) };
$("scene").append(...app.SCENES.map((s, i) => new Option(`${i + 1} ${s.name}`, i)));
$("sample").onclick = () => busy(async () => {
  const scene = app.SCENES[+$("scene").value];
  tab("app");
  guide = startGuide(tell, scene.steps);
  let result;
  try {
    result = await Promise.race([scene.run(ctx), guide.broken]);
  } catch (err) {
    if (!(err instanceof Quit)) throw err;
    tell("info", "途中でやめました", ["左の画面は、そのまま続けて使えます。"]);
    return;
  } finally { guide.end(); guide = null; }
  const { record, done, lines = [], expected } = result;
  if (record.stopped && !expected) { tell("stop", "途中で止まりました", record.stopped.reasons, seeBack()); return; }
  record.why = scene.why;
  now = record;
  drawPick();
  draw();
  $("badge").hidden = false;
  tell("done", done, lines, seeBack());   // 裏側へは、押したときに移る（スマホ）
});
if (app.fill) $("fill").onclick = () => busy(async () => {
  tab("app");
  await app.fill(ctx, true);   // 止まらずに入れる
  tell("info", "見本の値を入れました", ["中を見たり直したりして、画面の「提出する」を押すと登録されます。"]);
});
$("reset").onclick = () => busy(async () => {
  await call("reset");
  app.restart?.();
  records.length = 0;
  now = null;
  drawPick();
  $("detail").replaceChildren(el("p", { class: "empty" }, "最初の状態に戻しました。"));
  frame.go(app.home);
});
document.querySelectorAll(".tabs button").forEach((b) => { b.onclick = () => tab(b.dataset.to); });
document.querySelectorAll("[data-close]").forEach((b) => { b.onclick = () => b.closest("dialog").close(); });
$("about-open").onclick = () => $("about").showModal();
$("go-back").onclick = () => frame?.back();
$("home").onclick = () => frame?.go(app.home);

window.demoWindow = (win) => app.window?.(win, { live, frame });   // 画面の JS が動く前に呼ばれる（在室管理だけ）

// ---- 起動 ----
const slow = setTimeout(() => bootFailed("時間がかかりすぎています"), 120000);   // 遅い回線でも、ふつうは30秒ほど
try {
  [frame] = await Promise.all([openFrame($("frame"), sid, ask, inFrame, params.has("plain")), started]);
  $("mode").textContent = frame.mode === "sw" ? "画面の通信は、Service Worker が受け取って、ブラウザの中のサーバー役に渡しています。"
    : "この開き方では Service Worker が使えないため、簡易な方法で画面をつないでいます（新しいタブの代わりに、上に重ねて出ます）。";
  frame.go(app.home);
  await until(() => doc()?.body && app.opened(doc()), "最初の画面が出ません");
  clearTimeout(slow);
  $("boot").hidden = true;
  buttons.forEach((b) => { if ($(b)) $(b).disabled = false; });
  window.demoTimes = { ...times, shown: Math.round(performance.now()), mode: frame.mode };   // 重さを測る試験が読む
} catch (err) {
  console.error(err);
  clearTimeout(slow);
  bootFailed(err.message || "理由が分かりません");
}
