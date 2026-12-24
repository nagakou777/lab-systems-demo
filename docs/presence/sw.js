// 左の画面（iframe）の通信を横取りし、親のページ（shell.js）に渡す。サーバーには届かない。
// 道の形：<置き場所>/app/<番号>/<本物のアプリの道>。番号は開いているデモのページごとに違う。
const BASE = new URL("./app/", self.location).pathname;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin === self.location.origin && url.pathname.startsWith(BASE)) e.respondWith(relay(e.request, url));
});

async function relay(request, url) {
  const [sid] = url.pathname.slice(BASE.length).split("/", 1);
  const body = ["GET", "HEAD"].includes(request.method) ? null : await request.arrayBuffer();
  const pages = (await self.clients.matchAll({ type: "window", includeUncontrolled: true }))
    .filter((c) => !new URL(c.url).pathname.startsWith(BASE));
  const message = {
    type: "demo-request", sid, method: request.method, path: url.pathname.slice(BASE.length + sid.length) || "/",
    query: url.search.slice(1), headers: Object.fromEntries(request.headers), page: request.mode === "navigate",
  };
  const answer = await new Promise((resolve) => {
    if (!pages.length) resolve(null);
    let left = pages.length;
    for (const page of pages) {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = ({ data }) => { if (data) resolve(data); else if (!--left) resolve(null); };
      page.postMessage({ ...message, body }, [port2]);
    }
  });
  if (!answer) {
    return new Response("<!DOCTYPE html><meta charset=utf-8><p>デモのページが閉じられています。デモのページを開き直してください。</p>",
      { status: 503, headers: { "content-type": "text/html; charset=utf-8" } });
  }
  const empty = [204, 303, 302, 304, 307].includes(answer.status);
  return new Response(empty ? null : answer.body, { status: answer.status, headers: answer.headers });
}
