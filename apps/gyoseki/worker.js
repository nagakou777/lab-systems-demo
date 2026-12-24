// ブラウザの中のサーバー役。画面とは別の Worker で Python（Pyodide）を動かし、本物のアプリに通信を渡す。
import { loadPyodide } from "./pyodide/pyodide.mjs";

const say = (stage, extra) => postMessage({ type: "stage", stage, at: Math.round(performance.now()), ...extra });
const get = async (name) => {
  const r = await fetch(name);
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return r.arrayBuffer();
};
let bridge, toPy;

async function boot() {
  say("runtime");
  const files = Promise.all([get("./site.zip"), get("./app.zip")]);   // Python の用意と同時に読む
  const py = await loadPyodide({ indexURL: new URL("./pyodide/", import.meta.url).href, env: { HOME: "/tmp", LANG: "C.UTF-8" } });
  say("files");
  const [site, app] = await files;
  py.unpackArchive(site, "zip", { extractDir: "/lib/demo-site" });
  py.unpackArchive(app, "zip", { extractDir: "/app" });
  say("app");
  py.runPython("import sys; sys.path[:0] = ['/app', '/lib/demo-site']");
  bridge = py.pyimport("bridge");
  toPy = (v) => py.toPy(v);
  say("ready", { python: py.runPython("sys.version.split()[0]") });
}
const booted = boot();
booted.catch((err) => postMessage({ type: "failed", error: String(err) }));

const jobs = {
  async request({ method, path, query, headers, body, prefix }) {
    const bytes = new Uint8Array(body || 0);
    const out = await bridge.handle.callKwargs({ method, path, query, headers: toPy(headers), body: bridge.to_bytes(bytes), prefix });
    const r = out.toJs({ dict_converter: Object.fromEntries });
    out.destroy();
    const data = r.body.slice();
    return [{ status: r.status, headers: r.headers, body: data.buffer, record: JSON.parse(r.record) }, [data.buffer]];
  },
  async source({ file, line }) { return [JSON.parse(bridge.source(file, line)), []]; },
  async reset() { bridge.reset(); return [{}, []]; },
};
onmessage = async ({ data }) => {
  try {
    await booted;
    const [result, transfer] = await jobs[data.job](data);
    postMessage({ type: "done", id: data.id, result }, transfer);
  } catch (err) {
    postMessage({ type: "done", id: data.id, error: String(err) });
  }
};
