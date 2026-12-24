// 右の「裏側」の共通の所：記録（record）の読み方。やさしいモード（easy.js）とコードのモード（code.js）が使う。
export function el(tag, props = {}, ...children) {
  const { class: cls, data, ...rest } = props;
  const e = Object.assign(document.createElement(tag), rest);
  if (cls) e.className = cls;
  if (data) Object.assign(e.dataset, data);
  e.append(...children);
  return e;
}
export const isWrite = (s) => /^\s*(INSERT|UPDATE|DELETE|REPLACE)/i.test(s.sql);
export const isTx = (s) => /^\s*(BEGIN|START TRANSACTION|COMMIT|ROLLBACK)/i.test(s.sql);
export const isRead = (s) => !isWrite(s) && !isTx(s) && !/^\s*PRAGMA/i.test(s.sql);
export const wrote = (r) => r.changes.length + r.files.length + r.notices.length > 0;
export const valueOf = (r, key) => r.form.find(([k]) => k === key)?.[1] || "";
