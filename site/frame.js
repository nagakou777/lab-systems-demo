// 左の画面に、本物のアプリの画面を出す2つのやり方。
//   sw   … Service Worker が通信を横取りする（https と、このPCの localhost で使える。画面から見ると本物のサーバーと同じ）
//   plain … Service Worker が使えない所（http の家の LAN・一部のプライベートモード）。画面を書き込み、リンク・送信・fetch を受け取る
// onError(文) … 画面の中の JS が止まったときに呼ぶ
// ask({method, path, query, headers, body, page}) → {status, headers, body(ArrayBuffer)}

export async function openFrame(iframe, sid, ask, onError, forcePlain) {
  const base = new URL(`./app/${sid}`, location.href).pathname;
  if (!forcePlain && window.isSecureContext && navigator.serviceWorker) {
    try { return await swFrame(iframe, base, sid, ask, onError); } catch (err) { console.warn("Service Worker を使えません", err); }
  }
  return plainFrame(iframe, base, ask, onError);
}

async function swFrame(iframe, base, sid, ask, onError) {
  iframe.addEventListener("load", () => iframe.contentWindow.addEventListener("error", (e) => onError(e.message)));
  navigator.serviceWorker.addEventListener("message", async ({ data, ports }) => {
    if (data?.type !== "demo-request") return;
    if (data.sid !== sid) { ports[0].postMessage(null); return; }
    ports[0].postMessage(await ask(data));
  });
  navigator.serviceWorker.startMessages();
  const reg = await navigator.serviceWorker.register("./sw.js");
  const sw = reg.active || reg.waiting || reg.installing;
  if (sw.state !== "activated") {
    await new Promise((ok, ng) => sw.addEventListener("statechange", () => {
      if (sw.state === "activated") ok(); else if (sw.state === "redundant") ng(new Error("redundant"));
    }));
  }
  return {
    mode: "sw", base,
    go: (path) => iframe.contentWindow.location.assign(base + path),
    back: () => iframe.contentWindow.history.back(),
  };
}

// plain：1画面ごとに新しい iframe を作って書き込む。
// 同じ iframe に書き直すと、前の画面の JS の変数（const）が残り、次の画面の JS が「もうある」と言って止まる
// （登録の画面を2回目に開くと、欄が開かず登録できなかった）。
function plainFrame(first, base, ask, onError) {
  const assets = new Map();
  const appUrl = (href) => {   // このアプリの中の道なら URL、ほかは null
    const u = new URL(href, location.origin);
    return u.origin === location.origin && u.pathname.startsWith(base) ? u : null;
  };

  async function send(url, init = {}, page = false) {
    let method = init.method || "GET", req = new Request(url, { ...init, method });
    for (let hop = 0; hop < 6; hop++) {
      const body = method === "GET" ? null : await req.arrayBuffer();
      const u = new URL(req.url);
      const res = await ask({ method, path: u.pathname.slice(base.length) || "/", query: u.search.slice(1), headers: Object.fromEntries(req.headers), body, page });
      if (![301, 302, 303, 307].includes(res.status)) return { res, url: u };
      method = "GET";
      req = new Request(new URL(res.headers.location, u));
    }
    throw new Error("転送が多すぎます");
  }

  async function asset(url) {
    if (!assets.has(url.href)) {
      assets.set(url.href, send(url.href).then(({ res }) => URL.createObjectURL(new Blob([res.body], { type: res.headers["content-type"] }))));
    }
    return assets.get(url.href);
  }

  function download(res, url) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([res.body], { type: res.headers["content-type"] }));
    a.download = decodeURIComponent((res.headers["content-disposition"] || "").split("''")[1] || url.pathname.split("/").pop());
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);   // 保存が済んだら手放す（ためない）
  }

  // iframe 1つ分（左の画面・アプリの中のポップアップ・「新しいタブ」の代わりの窓）
  function pane(frame) {
    const visited = [];

    async function show({ res, url }, hash) {
      if (!(res.headers["content-type"] || "").includes("text/html") || /attachment/.test(res.headers["content-disposition"] || "")) { download(res, url); return; }
      const doc = new DOMParser().parseFromString(new TextDecoder().decode(res.body), "text/html");
      await Promise.all([...doc.querySelectorAll("script[src], link[rel=stylesheet], img[src]")].map(async (el) => {
        const key = el.localName === "link" ? "href" : "src";
        const u = appUrl(new URL(el.getAttribute(key), url).href);
        if (u) el.setAttribute(key, await asset(u));
      }));
      const next = frame.ownerDocument.createElement("iframe");
      for (const a of frame.attributes) if (a.name !== "src") next.setAttribute(a.name, a.value);
      frame.replaceWith(next);
      frame = next;
      hook(frame.contentWindow, url.pathname + url.search + hash, "<!DOCTYPE html>" + doc.documentElement.outerHTML);
      visited.push(url.pathname + url.search);
    }

    async function move(href, init) {
      const u = new URL(href, location.origin);
      await show(await send(u.href.split("#")[0], init, true), u.hash);
    }

    function submit(form, button) {
      const data = new FormData(form, button || undefined);
      const get = (name) => button?.getAttribute("form" + name) || form.getAttribute(name) || "";
      const url = new URL(get("action") || frame.contentWindow.location.href, location.origin);
      if (get("method").toLowerCase() !== "post") { url.search = new URLSearchParams(data); return move(url.href); }
      return move(url.href, { method: "POST", body: get("enctype").includes("multipart") ? data : new URLSearchParams(data) });
    }

    function hook(win, path, html) {
      win.document.open();
      win.history.replaceState(null, "", path);
      win.fetch = async (input, init) => {
        const u = appUrl(typeof input === "string" ? new URL(input, win.location.href).href : input.url);
        if (!u) return fetch(input, init);
        const { res } = await send(u.href, init);
        return new Response(res.body, { status: res.status, headers: res.headers });
      };
      win.addEventListener("error", (e) => { if (e.message) onError(e.message); });
      win.addEventListener("click", (e) => {
        const a = e.target.closest?.("a[href]");
        if (!a || e.defaultPrevented) return;
        const u = appUrl(a.href);
        if (!u || (u.hash && u.pathname + u.search === win.location.pathname + win.location.search)) return;
        e.preventDefault();
        if (a.target === "_blank") openTab(u.href); else move(u.href);
      });
      win.addEventListener("submit", (e) => {
        if (e.defaultPrevented) return;
        e.preventDefault();
        submit(e.target, e.submitter);
      });
      win.HTMLFormElement.prototype.submit = function () { submit(this); };
      const src = Object.getOwnPropertyDescriptor(win.HTMLIFrameElement.prototype, "src");
      Object.defineProperty(win.HTMLIFrameElement.prototype, "src", {   // アプリの中のポップアップ（ファイル名をつくる画面）
        ...src,
        set(value) { const u = appUrl(new URL(value, win.location.href).href); if (u) pane(this).move(u.href); else src.set.call(this, value); },
      });
      win.navigation?.addEventListener("navigate", (e) => {   // location.href = … で移る所
        const u = appUrl(e.destination.url);
        if (!u || !e.cancelable || e.hashChange || e.navigationType === "replace" || e.formData) return;
        e.preventDefault();
        move(u.href);
      });
      win.document.write(html);
      win.document.close();
    }
    return { move, back: () => { visited.pop(); const p = visited.pop(); if (p) move(p); } };
  }

  function openTab(href) {   // 「新しいタブで開く」リンク：書きかけの画面を残したまま、上に重ねて出す
    const dialog = document.getElementById("tab");
    const frame = document.createElement("iframe");
    frame.title = "別に開いた画面";
    dialog.querySelector("iframe")?.remove();
    dialog.append(frame);
    dialog.showModal();
    pane(frame).move(href);
  }

  const main = pane(first);
  return { mode: "plain", base, go: (path) => main.move(base + path), back: main.back };
}
