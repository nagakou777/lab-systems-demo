// 場面：本物の画面のボタンを押して進める（SCENES）。1手ごとに ctx.step で止まり、見ている人が進める（site/guide.js）。steps はその回数。裏側に出るのは、そのときの本物の記録。
// why は「なぜこの作りか」（本体のコードの説明に書いてある理由だけを書く）。
export async function until(test, what, ms = 20000) {
  for (const end = performance.now() + ms; performance.now() < end;) {
    const v = test();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(`${what}（${ms / 1000} 秒待ちました）`);
}
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function home({ frame, doc }) {   // 一覧の画面を開き直す
  const old = doc();
  frame.go("/");
  return until(() => { const d = doc(); return d && d !== old && d.querySelector(".user-card") && d; }, "一覧の画面が開きません");
}

async function press(ctx) {   // 退出している人がいれば入室、いなければ1人目を退出にする
  const d = await home(ctx);
  const out = d.querySelector(".user-card.status-OUT"), id = [...d.querySelectorAll(".user-card")].indexOf(out || d.querySelector(".user-card"));
  const card = d.querySelectorAll(".user-card")[id];
  const name = card.querySelector(".user-name").textContent, word = out ? "入室" : "退出";
  await ctx.step(`${name}さんの名札を押します`, { press: () => d.querySelectorAll(".user-card")[id] });   // 一覧は描き直されるので、そのつど探す
  await ctx.step(`「${word}」を押します`, { press: () => d.querySelector(out ? "#status-modal .btn-in" : "#status-modal .btn-out") });
  const answer = (async () => { for (;;) { const r = await ctx.next(); if (r.method === "POST" && r.path === "/api/status") return r; } })();
  const record = await answer;
  return { record, done: `${name}さんの「${word}」を記録しました` };
}

const clock = (at) => new Date(at).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
async function morning(ctx) {
  await home(ctx);
  await ctx.step("時計を、次の朝4時まで進めます", { lines: ["退出を押さずに帰った人が、何人か残っています。"] });
  const { records } = await ctx.call("advance", { hour: 4 });
  for (const r of records) {
    r.record = { method: "時計", path: r.when, clock: `${clock(r.at)} になった`, form: [], query: "", status: 0, kind: "", bytes: 0, ...r, stopped: null };
    delete r.record.when;
    ctx.remember(r.record);
  }
  const daily = records.findLast((r) => r.when === "0 4 * * *");
  if (!daily) throw new Error("朝4時に、退室にする人がいませんでした");
  await wait(600);
  const names = (r) => r.changes.filter((c) => c.table === "users").map((c) => c.row.name + "さん").join("、");
  return { record: daily.record, done: `朝4時に、${names(daily)}を自動で退室にしました`,
    lines: records.filter((r) => r !== daily).map((r) => `その前の ${clock(r.at)} には、離席が6時間を超えた${names(r)}も退室になりました（上の「操作」で選べます）。`) };
}

export const SCENES = [
  { name: "名札を押す", run: press, steps: 2,
    why: "記録する時刻は、先に秒まで切り捨てます。データベースに丸めさせると、今入れた行が「今より後」になって、数え落とすことがあるためです。" },
  { name: "押し忘れて帰った人（朝4時）", run: morning, steps: 1,
    why: "長く残っている人は、毎朝4時に自動で退室にします。ごほうびの判定も、自分で退出を押したときと同じように通します。通さないと、取りこぼすごほうびがあるためです。" },
];
