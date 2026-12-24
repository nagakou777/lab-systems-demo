// 場面の進め方：1手ごとに「次に何をするか」を上に出して止まり、見ている人が「つぎへ」（か、左の印の付いた所）を押すまで進めない。
// 自動で次々に画面が変わると、何が起きたのか分からないため。
import { el } from "./back.js";

export class Quit extends Error {}   // 「やめる」を押した
const MARK = "4px solid #e8590c", LIMIT = 60000;

export function startGuide(tell, total) {
  let count = 0, timer, fail, tidy = () => {};
  const broken = new Promise((_, ng) => { fail = ng; });   // やめた・進まない。場面（scene.run）と競わせる
  broken.catch(() => {});
  const watch = () => { clearTimeout(timer); timer = setTimeout(() => fail(new Error("60 秒たっても終わりません")), LIMIT); };   // 人を待つ間は数えない
  watch();

  // title＝次にすること、lines＝説明、at＝印を付ける所、press＝印を付けて、進むときに押す所（どちらも、そのつど要素を返す関数）
  function step(title, { lines = [], at, press } = {}) {
    const find = press || at;
    clearTimeout(timer);
    return new Promise((ok) => {
      let marked = null, old = "";
      const unmark = () => { if (marked) marked.style.outline = old; marked = null; };
      const gone = () => { const e = find?.(); return find && !(e?.isConnected && e.ownerDocument.defaultView); };
      const mark = () => {   // 画面が描き直されたら、付け直す
        const e = gone() ? null : find?.();
        if (e === marked || !e) return;
        unmark();
        marked = e;
        old = e.style.outline;
        e.style.outline = MARK;
        e.scrollIntoView({ block: "center" });
      };
      const pressed = (e) => { if (press && e.target.closest && press()?.contains(e.target)) go(); };   // 左の本物のボタンを、自分で押したとき
      const doc = press?.()?.ownerDocument;
      const next = el("button", { onclick: () => {
        if (gone()) { fail(new Error("左の画面が、途中で別の画面に変わりました。もう一度「動かす」を押してください。")); return; }
        const button = press?.();
        go();
        button?.click();
      } }, "つぎへ");
      const quit = el("button", { class: "quiet", onclick: () => fail(new Quit()) }, "やめる");
      tidy = () => { clearInterval(again); doc?.removeEventListener("click", pressed, true); unmark(); next.disabled = true; tidy = () => {}; };
      const go = () => { tidy(); watch(); ok(); };
      count += 1;
      tell("guide", title, lines, next, quit);
      document.querySelector("#tell > div").prepend(el("span", { class: "count" }, `${count} / ${total}`));
      doc?.addEventListener("click", pressed, true);
      const again = setInterval(mark, 400);
      mark();
    });
  }
  return { step, broken, end() { clearTimeout(timer); tidy(); } };
}
