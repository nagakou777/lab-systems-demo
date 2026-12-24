// 業績報告のデモだけの言葉と読み方。共通の見せ方（site/）が、ここの app を読む。
import { valueOf } from "./back.js";
import { SCENES, fill, restart, until } from "./scenes.js";
export { until };

// 操作の、ふだんの言葉での名前
function nameOf(r) {
  if (r.method === "POST") {
    if (r.path === "/report") return valueOf(r, "precheck") ? "送る前の確認" : "業績を登録";
    if (/^\/reports\/\d+\/edit$/.test(r.path)) return valueOf(r, "precheck") ? "直す前の確認" : "業績を直す";
    if (r.path === "/report/cite") return "引用文の下書き";
    if (r.path === "/filename/check") return "ファイル名の確認";
    return "送信";
  }
  return "画面を開く";
}

// 止まった理由を返事から読む。{kind: "error"|"warning"|"twice"|"broken", reasons: [文]}。止まっていなければ null
function stopOf(r, body) {
  const text = () => new TextDecoder().decode(body);
  if (r.status >= 500) return { kind: "broken", reasons: ["アプリの中で思いがけないエラーが起きました。"] };
  if (r.method !== "POST") return null;
  if (r.kind.includes("json")) {
    let d;
    try { d = JSON.parse(text()); } catch { return null; }
    if (d.errors?.length) return { kind: "error", reasons: d.errors };
    if (d.warnings?.length) return { kind: "warning", reasons: d.warnings };
    if (r.path === "/filename/check" && d.ok === false) return { kind: "error", reasons: [d.reason] };
    return null;
  }
  if (r.status < 400) return null;
  const doc = new DOMParser().parseFromString(text(), "text/html");
  const reasons = [...doc.querySelectorAll(".errors li, .warnings li")].map((x) => x.textContent.trim());
  if (r.status === 409 && !reasons.length) return { kind: "twice", reasons: ["同じ送信がもう届いていたので、2回目は保存しませんでした。"] };
  return { kind: "error", reasons: reasons.length ? reasons : [doc.querySelector("main p, h1")?.textContent.trim() || `返事は ${r.status} でした。`] };
}

export const app = {
  home: "/", nameOf, stopOf, SCENES, fill, restart,
  opened: (doc) => doc.querySelector("main, nav, h1"),   // 最初の画面が出たか
  // コードのモード
  noise: /^(core\/(i18n|web_templates|version)|lang\/)/,
  main: /^(features|exchange|admin)\/|^main/,
  checks: /^rules\/(validate|filename_rule|authors)/,
  transaction: "BEGIN から COMMIT までが1つの取引です。途中で失敗したら、全部なかったことになります。",
  noticeTitle: "Teams への通知",
  noticeWhy: "記録を確定（COMMIT）してから送ります。デモでは送らず、ここに出すだけです。",
  noticeText: (n) => new DOMParser().parseFromString((n.text || JSON.stringify(n)).replace(/<br\s*\/?>/g, "\n"), "text/html").body.textContent,
  // やさしいモード
  books: {   // 表の名前 → ふだんの言葉
    reports: "業績の台帳", submissions: "受付番号の控え", notification_events: "お知らせの控え", stored_files: "ファイルの控え",
    file_links: "ファイルの控え", trips: "出張の台帳", report_revisions: "直す前の控え", audit_log: "直した記録", progress: "進捗資料の台帳",
    members: "名簿", member_terms: "所属の記録", photos: "写真の台帳", events: "行事の台帳",
  },
  about: (r) => { const t = valueOf(r, "title"), who = valueOf(r, "member_name"); return t ? [`${who ? who + "さんの" : ""}「${t}」`] : []; },
  received: "書類を受け取り、担当に渡した",
  checked: "書きもれや、日付の食い違いがないかを調べた",
  told: "研究室のみんなに知らせた",
};
