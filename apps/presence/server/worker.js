// ブラウザの中のサーバー役（在室管理）。受け渡しの形は、業績報告の worker.js と同じ。
import * as server from "./server.js";

const say = (stage) => postMessage({ type: "stage", stage, at: Math.round(performance.now()) });
const booted = (async () => {
  say("runtime");
  const got = await fetch("./app.json");
  if (!got.ok) throw new Error(`app.json: ${got.status}`);
  const bundle = await got.json();
  globalThis.__functions = bundle.functions;
  say("app");
  await server.boot({ bundle, wasmUrl: new URL("./sql-wasm.wasm", import.meta.url).href });
  server.stream((text) => postMessage({ type: "event", text }));
  say("ready");
})();
booted.catch((err) => { console.error(err); postMessage({ type: "failed", error: String(err?.stack || err) }); });

// 本体の画面が使う道だけを書き換える（「/"/g」のような正規表現を壊さないように）
const QUOTED = /(["'`])\/(?=(?:api|admin|stats|achievements|sounds)\b)/g, ATTR = /((?:href|action|src)=["'])\/(?=["'?#])/g;
const jobs = {
  async request({ prefix, ...req }) {
    const r = await server.handle(req);
    if (/text\/html|javascript/.test(r.headers["content-type"] || "")) {
      let text = r.body.toString("utf8").replace(QUOTED, `$1${prefix}/`).replace(ATTR, `$1${prefix}/`);
      if (r.headers["content-type"].includes("html")) text = text.replace("<head>", "<head><script>parent.demoWindow?.(window)</script>");
      r.body = Buffer.from(text);
    }
    const data = new Uint8Array(r.body).slice();
    return [{ ...r, body: data.buffer }, [data.buffer]];
  },
  async source({ file, line }) { return [server.source(file, line), []]; },
  async reset() { await server.reset(); return [{ now: server.now() }, []]; },
  async advance({ hour }) { const records = await server.advance(hour); return [{ records, now: server.now() }, []]; },
};
onmessage = async ({ data }) => {
  try {
    await booted;
    const [result, transfer] = await jobs[data.job](data);
    postMessage({ type: "done", id: data.id, result }, transfer);
  } catch (err) {
    console.error(err);
    postMessage({ type: "done", id: data.id, error: String(err) });
  }
};
