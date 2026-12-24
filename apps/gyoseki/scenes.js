// 場面：本物の画面に値を入れ、本物のボタンを押して進める（SCENES）。1手ごとに ctx.step で止まり、見ている人が進める（site/guide.js）。steps はその回数。裏側に出るのは、そのときの本物の記録。
// 場面を足すときは SCENES に足す。why は「なぜこの作りか」（本体のコードの説明に書いてある理由だけを書く）。
import { valueOf } from "./back.js";

const TITLE = "ブラウザの中で動くサーバーの試作";
const VALUES = { held_in: "国内", session: "3C-07", city: "見本市" };
let times = 0;
export const restart = () => { times = 0; };

export async function until(test, what, ms = 20000) {
  for (const end = performance.now() + ms; performance.now() < end;) {
    const v = test();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(`${what}（${ms / 1000} 秒待ちました）`);
}

const setter = (d) => {   // 欄に値を入れて、人が入れたときと同じ知らせ（input・change）を出す
  const fire = (e) => { for (const t of ["input", "change"]) e.dispatchEvent(new d.defaultView.Event(t, { bubbles: true })); };
  const set = (root, name, value) => {
    const all = [...root.querySelectorAll(`[name="${name}"]`)];
    const e = all[0]?.type === "radio" ? all.find((x) => x.value === value) : all[0];
    if (!e) throw new Error(`画面に「${name}」の欄がありません`);
    if (e.type === "radio") e.checked = true; else e.value = value;
    fire(e);
  };
  return { fire, set };
};

async function open({ frame, doc }, path, id) {   // 画面を開き、id の要素が出るまで待つ
  const old = doc();
  frame.go(path);
  return until(() => { const x = doc(); return x && x !== old && x.readyState === "complete" && x.getElementById(id) && x; }, "画面が開きません");
}

function ready(form) {   // 入れたつもりで入っていない所を、送る前に見つける（選ぶ欄が開いていない・必須が空）
  if (form.querySelector("#trip-switch").disabled) throw new Error("出張の設問の欄が開いていません");
  const empty = [...form.elements].filter((e) => e.willValidate && !e.validity.valid);
  if (empty.length) throw new Error(`入っていない欄があります：${[...new Set(empty.map((e) => e.closest(".field")?.querySelector(".label")?.firstChild.textContent.trim() || e.name))].join("、")}`);
  const button = form.querySelector("button[type=submit].primary");
  button.scrollIntoView({ block: "center" });
  return button;
}

export async function fill(ctx, plainly) {   // 学会発表を1件入れる。送信ボタンを返す。場面の中では、入れる前に1度止まる
  const d = await open(ctx, "/report", "report-form");
  if (!plainly) await ctx.step("業績を登録する画面です。見本の値を入れます", { lines: ["学会発表を1件、書いたことにします。"] });
  const form = d.getElementById("report-form"), { fire, set } = setter(d);
  set(form, "member_name", "仮名 太郎");
  set(form, "category", "C");
  const box = form.querySelector('fieldset[data-cat="C"]');
  const author = box.querySelector('[name="authors_member_0"]');
  author.value = [...author.options].find((o) => o.textContent.includes("仮名 太郎")).value;
  fire(author);
  const conference = box.querySelector('[name="conference"]');
  conference.value = conference.options[1].value;
  fire(conference);
  times += 1;   // 2回目からは題目を変える（同じ題目だと、本物の「二重に出していませんか」の確認で止まる）
  set(box, "title", times > 1 ? `${TITLE}（その${times}）` : TITLE);
  for (const [k, v] of Object.entries(VALUES)) set(box, k, v);
  const day = new Date().toLocaleDateString("sv");
  for (const k of ["period_start", "period_end", "presented_on"]) set(box, k, day);
  set(form, "went_on_trip", "no");
  set(form, "got_award", "no");
  return ready(form);
}

// 送って、結果の記録（できた／止まった）が出るまで待つ。next() は次に起きた操作の記録を返す
async function send(ctx, button, title, lines = []) {
  const path = button.ownerDocument.location.pathname, { next } = ctx;
  await ctx.step(title, { lines, press: () => button });
  for (;;) {
    const r = await next();
    if (r.method !== "POST" || !path.endsWith(r.path)) continue;
    if (r.stopped || !valueOf(r, "precheck")) return r;
  }
}

async function register(ctx) {
  const button = await fill(ctx);
  return { record: await send(ctx, button, "値が入りました。「提出する」を押します", ["入った値は、上に動かすと見られます。"]), done: "登録できました" };
}

async function twice(ctx) {
  const button = await fill(ctx);
  const same = [...new (ctx.doc().defaultView.FormData)(button.form)].filter(([, v]) => typeof v === "string");   // 1回目と同じ中身（同じ番号つき）
  const first = await send(ctx, button, "1回目：「提出する」を押します");
  if (first.stopped) return { record: first, done: "" };
  await until(() => ctx.doc()?.readyState === "complete" && !ctx.doc().getElementById("report-form"), "1回目の返事の画面が出ません");
  await ctx.step("1回目は登録できました。2回目：同じ書類をもう1回送ります", { lines: ["「同じ業績がもうあります」という確認にも、「はい」と答えたことにします。"] });
  const d = ctx.doc(), url = ctx.frame.base + "/report";
  const body = new d.defaultView.FormData();
  for (const [k, v] of same) body.append(k, v);
  body.set("precheck", "1");
  const asked = await (await d.defaultView.fetch(url, { method: "POST", body })).json();   // 本物の画面が送る前にする確認
  const form = d.createElement("form");
  Object.assign(form, { method: "post", action: url, enctype: "multipart/form-data", hidden: true });
  for (const [name, value] of [...same, ["confirm_warnings", asked.warnings_key]]) form.append(Object.assign(d.createElement("textarea"), { name, value }));
  d.body.append(form);
  const answer = (async () => { for (;;) { const r = await ctx.next(); if (r.page && r.method === "POST") return r; } })();
  form.submit();
  const record = await answer;
  if (record.stopped?.kind !== "twice") return { record, done: "" };
  return { record, done: "2回目は保存されませんでした", lines: ["2回届きましたが、台帳に書かれたのは1件だけです。"], expected: true };
}

async function filename(ctx) {
  const button = await fill(ctx);
  const d = ctx.doc(), win = d.defaultView;
  const input = d.querySelector('fieldset[data-cat="C"] input[name="file_slides_file"]');
  const box = input.closest(".field") || input.parentElement;
  await ctx.step("「発表.pptx」という名前のファイルを付けます", { at: () => box });
  const files = new win.DataTransfer();
  files.items.add(new win.File(["PK\x03\x04 demo"], "発表.pptx", { type: "application/octet-stream" }));
  input.files = files.files;
  setter(d).fire(input);
  const fix = await until(() => box.querySelector(".name-check-bad button"), "ファイル名の確認の返事が出ません");
  await ctx.step("決まりと違う名前だと言われました。直すボタンを押します", { press: () => fix });
  const wizard = await until(() => { const w = d.querySelector("dialog[open] iframe")?.contentDocument; return w?.readyState === "complete" && w.getElementById("w-use") && w; }, "ファイル名をつくる画面が開きません");
  const conf = wizard.getElementById("w-conf");
  if (!conf.value) {
    conf.value = valueOf({ form: [...new win.FormData(button.form)] }, "conference_code");
    setter(wizard).fire(conf);
  }
  await until(() => !wizard.getElementById("w-use").disabled || wizard.getElementById("w-err").textContent.trim(), "ファイル名ができません");
  if (wizard.getElementById("w-use").disabled) throw new Error("ファイル名をつくれません：" + wizard.getElementById("w-err").textContent.trim());
  const name = wizard.getElementById("w-out").textContent;
  await ctx.step("決まりどおりの名前ができました。この名前を使います", { lines: [name], press: () => wizard.getElementById("w-use") });
  await until(() => input.files[0]?.name === name && input.dataset.nameOk === "1", "名前が直りません");
  return { record: await send(ctx, button, "名前が直りました。「提出する」を押します"), done: "決まりどおりの名前で登録できました", lines: [`棚に置いた名前：${name}`] };
}

async function history(ctx) {
  const d = await open(ctx, "/reports/2/edit", "report-form");
  const form = d.getElementById("report-form"), title = form.querySelector('fieldset:not([disabled]) [name="title"]');
  const before = title.value, after = before.replace(/（改.*）$/, "") + `（改${(Number(before.match(/（改(\d+)）$/)?.[1]) || 0) + 1}）`;
  await ctx.step("登録ずみの業績の、題目を直します", { lines: [`「${before}」→「${after}」`], at: () => title });
  title.value = after;
  setter(d).fire(title);
  const record = await send(ctx, ready(form), "題目を直しました。送るボタンを押します");
  if (record.stopped) return { record, done: "" };
  await until(() => ctx.doc()?.readyState === "complete" && !ctx.doc().getElementById("report-form"), "直した後の画面が出ません");
  await ctx.step("直りました。「修正の履歴」の画面を開きます");
  const old = ctx.doc();
  ctx.frame.go("/reports/2/history");
  await until(() => ctx.doc() !== old && ctx.doc()?.querySelector(".data-box"), "履歴の画面が開きません");
  return { record, done: "直しました。直す前の内容も残っています", lines: ["画面には、本物の「修正の履歴」が出ています。"] };
}

export const SCENES = [
  { name: "見本で1件登録する", run: register, steps: 2,
    why: "送る前に、保存せずに中身だけを確かめます。画面を作り直さないので、止まっても、付けたファイルを選び直さずに済みます。" },
  { name: "送信が2回届いたとき", run: twice, steps: 3,
    why: "ボタンを押せなくするだけでは、古い画面や遅い回線で2回届くのを防ぎきれません。そこで、書類ごとに1回限りの番号を付け、同じ番号は1回しか保存しません。" },
  { name: "決まりと違う名前のファイル", run: filename, steps: 5,
    why: "名前の決まりは、サーバーの1か所だけに書いてあります。ファイルを選んだときも、送ったときも、同じ決まりで確かめます。" },
  { name: "登録した業績を直す", run: history, steps: 3,
    why: "ログインなしで誰でも直せるので、直すたびに前の内容を残し、あとで戻せるようにしています。" },
];
