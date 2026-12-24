// 裏側の記録。関数の始まりの印（enter）と、SQL を出す行の印（site）は、組み立てのとき（build.mjs）に写しへ入れる。本体のファイルは変えない。
let now = null, last = null;
export const trace = {
  start() { now = { calls: new Map(), sql: [], notices: [], events: [] }; },
  stop() { const t = now; now = null; return t && { calls: [...t.calls].map(([id, count]) => ({ ...globalThis.__functions[id], count })), sql: t.sql, notices: t.notices, events: t.events }; },
  sql(text) { now?.sql.push({ sql: text, at: last === null ? [] : [globalThis.__functions[last[0]] ? { ...globalThis.__functions[last[0]], line: last[1] } : null].filter(Boolean) }); },
  event(text) { if (now && !text.startsWith(":")) { if (text.startsWith("event:")) now.events.push(text); else if (now.events.length) now.events[now.events.length - 1] += text; } },
  notice(payload) { now?.notices.push(payload); },
};
globalThis.__enter = (id) => { if (now) now.calls.set(id, (now.calls.get(id) || 0) + 1); };
globalThis.__site = (id, line) => { last = [id, line]; };
