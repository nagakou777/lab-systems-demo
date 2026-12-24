// やさしいモード：同じ記録（record）から、「誰が何をしたか」を短い言葉の列にする。決め打ちの筋書きは置かない。
// 係の1つ1つは、記録にその事実があるときだけ出す。押すと、コードのモードの同じ所（part）が開く。
import { el, isRead } from "./back.js";
import { app } from "./app.js";

// 簡単な絵（線だけ）
const ICON = {
  you: '<circle cx="24" cy="15" r="8"/><path d="M8 42c1-11 8-16 16-16s15 5 16 16"/>',
  desk: '<circle cx="24" cy="12" r="6"/><path d="M14 27c1-6 5-8 10-8s9 2 10 8M5 28h38v13H5z"/>',
  check: '<rect x="10" y="7" width="28" height="35" rx="3"/><path d="M17 7V4h14v3M16 24l6 6 11-12"/>',
  book: '<path d="M24 11c-5-4-12-4-18-3v30c6-1 13-1 18 3 5-4 12-4 18-3V8c-6-1-13-1-18 3zM24 11v30M11 17h8M11 24h8M29 17h8"/>',
  shelf: '<path d="M6 6h36v36H6zM6 24h36M12 24V12h5v12M20 24V14h5v10M12 42V31h12v11"/>',
  speaker: '<path d="M7 19h8l13-9v28l-13-9H7zM34 17c4 4 4 10 0 14M38 12c7 7 7 17 0 24"/>',
  clock: '<circle cx="24" cy="24" r="18"/><path d="M24 13v11l8 5"/>',
  bell: '<path d="M10 35h28c-4-4-4-8-4-14a10 10 0 0 0-20 0c0 6 0 10-4 14zM20 40a4 4 0 0 0 8 0"/>',
};
const picture = (name) => {
  const box = el("span", { class: "pic" });
  box.innerHTML = `<svg viewBox="0 0 48 48" aria-hidden="true">${ICON[name]}</svg>`;
  return box;
};

const DID = { add: "1行書き足した", update: "書き直した", delete: "消した" };

function bookLines(r) {   // 台帳ごとに1行。同じ台帳の同じことはまとめる
  const seen = new Map();
  for (const c of r.changes) {
    const key = `${app.books[c.table] || "ほかの記録"}に、${DID[c.kind]}`;
    seen.set(key, (seen.get(key) || 0) + 1);
  }
  return [...seen].map(([k, n]) => (n > 1 ? `${k}（${n}か所）` : k)).map((k) => k.replace("に、書き直した", "を、書き直した").replace("に、消した", "から、消した"));
}
const folderName = (path) => path.split("\\").pop();

export function stepsOf(r) {
  const steps = [], add = (who, icon, part, text, more = [], state = "ok") => steps.push({ who, icon, part, text, more, state });
  const sent = r.form.filter(([k, v]) => v !== "" && k !== "form_token");
  const post = r.method === "POST", clock = r.method === "時計", stop = r.stopped;
  if (clock) add("時計", "clock", "sent", r.clock, ["人は何もしていない"]);
  else add("あなた", "you", "sent", post ? (sent.length > 3 ? `${sent.length}項目を書いて送った` : "ボタンを押した") : "画面を開いた", app.about(r));
  add(clock ? "見回り係" : "受付係", "desk", "calls", clock ? app.patrol(r) : post ? app.received : "どの画面を見たいのかを聞いた");
  const checked = r.calls.some((c) => app.checks.test(c.file));
  if (post && stop?.kind === "twice") add("受付係", "desk", "sql", "同じ書類がもう届いていることに気づき、止めた", stop.reasons, "stop");
  else if (post && stop) add("確認係", "check", checked ? "checks" : "calls", stop.kind === "broken" ? "途中で、うまくいかなくなった" : stop.kind === "warning" ? "気になる所があり、聞き返した" : "決まりと違う所があり、止めた", stop.reasons, "stop");
  else if (post && checked) add("確認係", "check", "checks", app.checked, ["問題なし"]);
  if (r.changes.length) add("台帳係", "book", "changes", bookLines(r)[0], bookLines(r).slice(1));
  else if (!stop && r.sql.some(isRead)) add("台帳係", "book", "sql", "台帳を見た（書きかえてはいない）");
  if (r.files.length) {
    const placed = r.files.filter((f) => f.op === "write" && folderName(f.path) !== "README.txt");   // README.txt は、置き場の案内（システムが作る）
    const at = r.files[0].path.split("\\").slice(-2).join(" の中の ");
    const made = r.files.filter((f) => f.op === "mkdir").at(-1);
    if (placed.length) add("書庫係", "shelf", "files", `ファイルを${placed.length}つ、棚に入れた`, placed.map((f) => `「${folderName(f.path)}」`));
    else if (made) add("書庫係", "shelf", "files", "資料を入れる場所を、棚に用意した", [`「${folderName(made.path)}」`]);
    else add("書庫係", "shelf", "files", "棚を整えた", [`「${at}」`]);
  }
  if (r.notices.length) add("お知らせ係", "bell", "notices", app.told, [app.noticeText(r.notices[0]).split("\n").map((t) => t.trim()).filter(Boolean).slice(0, 3).join("／")]);
  if (r.events?.length) add("放送係", "speaker", "events", "開いている全員の画面に「変わった」と知らせた");
  if (!clock) add("あなた", "you", "reply", stop ? (stop.kind === "twice" ? "もう届いていることが、画面に出た" : "どこを直せばよいかが、画面に出た") : post ? "画面が新しくなった" : "画面が出た");
  return steps;
}

export function drawEasy(r, openPart) {
  const steps = stepsOf(r);
  const slow = !matchMedia("(prefers-reduced-motion: reduce)").matches && r.method !== "GET";
  const list = el("ol", { class: "flow" + (slow ? " play" : "") }, ...steps.map((s, i) => {
    const li = el("li", { class: s.state }, el("button", { class: "card", title: "コードで見る", onclick: () => openPart(s.part) },
      picture(s.icon), el("span", { class: "say" }, el("b", {}, s.who), el("span", { class: "did" }, s.text), ...s.more.map((m) => el("small", {}, m))),
      el("span", { class: "more" }, "コード")));
    li.style.setProperty("--n", i);
    return li;
  }));
  const again = el("button", { class: "quiet", onclick: () => { const copy = drawEasy(r, openPart); list.parentNode.replaceChildren(...copy); } }, "もう一度流す");
  return [el("h2", { class: "easy-title" }, `${app.nameOf(r)}：裏側で起きたこと`), list, ...(slow ? [again] : [])];
}
