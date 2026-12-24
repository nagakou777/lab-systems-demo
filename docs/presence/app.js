// 在室管理のデモだけの言葉と読み方。共通の見せ方（site/）が、ここの app を読む。
import { valueOf } from "./back.js";
import { SCENES, until } from "./scenes.js";
export { until };

const STATUS = { IN: "入室", AWAY: "一時退出", DARKROOM: "暗室", OUT: "退出" };
const DAILY = "0 4 * * *";   // 本体が cron に頼んだ時刻（DAILY_AUTO_RESET_CRON の既定）
const WRONG = { CONFLICT: "もう、その状態になっています。", VALIDATION_ERROR: "送った内容が、決まりと合いません。", NOT_FOUND: "その人が見つかりません。" };
const people = (r) => r.changes.filter((c) => c.table === "users").map((c) => c.row.name);

function nameOf(r) {
  if (r.method === "時計") return r.path === DAILY ? "朝4時の自動退室" : "長い離席の自動退室";
  if (r.path === "/api/status") return `「${STATUS[valueOf(r, "new_status")] || "?"}」を押す`;
  return { "/api/users": "一覧を読む", "/api/runtime-config": "設定を読む", "/api/site-announcement": "お知らせを読む" }[r.path] || "統計などを読む";
}
function stopOf(r, body) {
  if (r.status >= 500) return { kind: "broken", reasons: ["アプリの中で思いがけないエラーが起きました。"] };
  if (r.status < 400) return null;
  try {
    const d = JSON.parse(new TextDecoder().decode(body));
    return { kind: "error", reasons: [`${WRONG[d.code] || "止まりました。"}（${d.error}）`] };
  } catch { return { kind: "error", reasons: [`返事は ${r.status} でした。`] }; }
}

// 画面の JS が使う EventSource の代わり：サーバー役からの知らせ（live）を、本物と同じ形の出来事にして渡す
const eventSource = (win, live) => class {
  constructor() {
    this.to = new win.EventTarget();
    let text = "";
    this.on = ({ detail }) => {
      if (win.closed) { this.close(); return; }
      text += detail;
      for (let end; (end = text.indexOf("\n\n")) >= 0; text = text.slice(end + 2)) {
        const [, name] = /^event: (.*)$/m.exec(text.slice(0, end)) || [], [, data] = /^data: (.*)$/m.exec(text.slice(0, end)) || [];
        if (name) this.to.dispatchEvent(new win.MessageEvent(name, { data }));
      }
    };
    live.addEventListener("text", this.on);
    win.addEventListener("pagehide", () => this.close());
  }
  addEventListener(...args) { this.to.addEventListener(...args); }
  close() { live.removeEventListener("text", this.on); }
};

export const app = {
  home: "/", wide: true, nameOf, stopOf, SCENES,
  opened: (doc) => doc.querySelector(".user-card"),
  window(win, { live }) {
    win.EventSource = eventSource(win, live);
    win.Audio = class { play() { return Promise.resolve(); } pause() {} };   // 音は鳴らさない
  },
  // コードのモード
  noise: /^(config|errors|middleware\/(asyncHandler|errorHandler))/,
  main: /^(controllers|jobs|services\/(statusService|publicService|adminService|sse|webhook))/,
  checks: /^(middleware\/validate|validation)/,
  transaction: "START TRANSACTION から COMMIT までが1つの取引です。途中で失敗したら、全部なかったことになります。",
  noticeTitle: "外への知らせ（Webhook）",
  noticeWhy: "送り先を設定したときだけ送ります。デモでは送らず、ここに出すだけです。",
  noticeText: (n) => (n.users || []).map((u) => `${u.name}：${STATUS[u.current_status]}`).join("\n"),
  // やさしいモード
  books: { users: "名札", status_logs: "出入りの記録", audit_logs: "操作の記録", user_achievements: "ごほうびの記録", monthly_achievement_logs: "今月のごほうびの記録", monthly_summaries: "月ごとのまとめ" },
  about: (r) => (r.path === "/api/status" && people(r)[0] ? [`${people(r)[0]}さんを「${STATUS[valueOf(r, "new_status")]}」に`] : []),
  received: "押されたボタンを、担当に伝えた",
  checked: "送られた内容の形が正しいかを調べた",
  told: "今の一覧を、外の表示先に送った",
  patrol: (r) => (r.path === DAILY ? `12時間以上、退出を押していない人を探した（${people(r).join("、")}さん）` : `6時間以上、一時退出のままの人を探した（${people(r).join("、")}さん）`),
};
