// build.sh から、Docker（node）の中で呼ぶ：node build.mjs <本体のフォルダ> <出力のフォルダ>
import * as esbuild from "esbuild";
import babel from "@babel/core";
import fs from "node:fs";
import path from "node:path";

const [app, out] = process.argv.slice(2).map((p) => path.resolve(p));
const here = import.meta.dirname, back = path.join(app, "backend");
const functions = [];   // 番号 → {file, line, end, func}

// 写しに印を入れる：関数の始めに __enter(番号)、○○.query(…) の前に __site(番号, 行)
const mark = ({ types: t }) => {
  const nameOf = (p) => p.node.id?.name || p.node.key?.name || p.parent.id?.name || p.parent.key?.name || p.parent.left?.property?.name || "";
  const call = (name, ...n) => t.callExpression(t.identifier(name), n.map((x) => t.numericLiteral(x)));
  return { visitor: {
    Function(p, { filename }) {
      if (!p.node.loc || p.node.__id !== undefined) return;
      const outer = p.findParent((x) => x.isFunction());   // (設定) => (req, res) => … の内側は、外側の名前で呼ぶ
      const func = nameOf(p) || (p.parentPath.isSequenceExpression() && outer?.node.__id !== undefined ? functions[outer.node.__id].func : "");
      if (!func) return;
      p.node.__id = functions.push({ file: path.relative(back, filename).replaceAll("\\", "/"), line: p.node.loc.start.line, end: p.node.loc.end.line, func }) - 1;
      p.get("body").isBlockStatement() ? p.get("body").unshiftContainer("body", t.expressionStatement(call("__enter", p.node.__id)))
        : p.get("body").replaceWith(t.sequenceExpression([call("__enter", p.node.__id), p.node.body]));
    },
    CallExpression(p) {
      const c = p.node.callee;
      if (!t.isMemberExpression(c) || c.property.name !== "query" || !t.isIdentifier(c.object) || !p.node.loc) return;
      const owner = p.findParent((x) => x.isFunction() && x.node.__id !== undefined);
      if (owner) c.object = t.sequenceExpression([call("__site", owner.node.__id, p.node.loc.start.line), c.object]);
    },
  } };
};
const shim = (f) => path.join(here, "shims", f);
const nodeModule = (n) => path.join(here, "node_modules", n);
const INSTEAD = {
  "mysql2/promise": shim("mysql.js"), http: shim("http.js"), https: shim("http.js"), fs: shim("fs.js"), "fs/promises": shim("fsp.js"),
  assert: shim("assert.js"), crypto: shim("small.js"), "node-cron": shim("small.js"), net: shim("small.js"), tty: shim("small.js"), axios: shim("small.js"), zlib: shim("small.js"),
  qrcode: shim("small.js"), pdfkit: shim("small.js"), ioredis: shim("small.js"), async_hooks: shim("small.js"),
  stream: nodeModule("readable-stream/lib/ours/browser.js"), events: nodeModule("events/events.js"), util: nodeModule("util/util.js"), path: nodeModule("path-browserify/index.js"),
  querystring: nodeModule("querystring-es3/index.js"), url: nodeModule("url/url.js"), string_decoder: nodeModule("string_decoder/lib/string_decoder.js"), buffer: nodeModule("buffer/index.js"),
};
const plugin = { name: "demo", setup(b) {
  b.onResolve({ filter: /^(node:)?[a-z_0-9/-]+$/ }, (a) => { const n = a.path.replace("node:", ""); return INSTEAD[n] ? { path: INSTEAD[n] } : undefined; });
  b.onResolve({ filter: /^app\// }, (a) => ({ path: path.join(back, a.path.slice(4)) }));
  b.onLoad({ filter: /\.js$/ }, async (a) => {
    if (!a.path.startsWith(back + path.sep) || a.path.includes("node_modules")) return undefined;
    const { code } = await babel.transformAsync(fs.readFileSync(a.path, "utf8"), { filename: a.path, plugins: [mark], configFile: false, babelrc: false, retainLines: true });
    return { contents: `const __dirname = ${JSON.stringify(path.posix.join("/app", path.relative(back, path.dirname(a.path))))};\n` + code, loader: "js" };
  });
} };
const read = (dir, keep, base = dir) => Object.fromEntries(fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  if (e.isDirectory()) return ["node_modules", "test"].includes(e.name) ? [] : Object.entries(read(p, keep, base));
  return keep(e.name) ? [[path.relative(base, p), fs.readFileSync(p, "utf8")]] : [];
}));

const built = await esbuild.build({
  metafile: true,
  entryPoints: [path.join(here, "worker.js")], outfile: path.join(out, "worker.js"), bundle: true, format: "esm", minify: true, platform: "browser", target: "es2022",
  plugins: [plugin], inject: [shim("globals.js")], define: { global: "globalThis" }, nodePaths: [path.join(here, "node_modules")], logLevel: "warning",
  loader: { ".wasm": "file" }, external: [],
});
fs.copyFileSync(nodeModule("sql.js/dist/sql-wasm.wasm"), path.join(out, "sql-wasm.wasm"));
fs.writeFileSync(path.join(out, "app.json"), JSON.stringify({
  functions, public: read(path.join(back, "public"), (n) => /\.(html|js|css)$/.test(n)),
  sources: read(back, (n) => n.endsWith(".js")), init: fs.readFileSync(path.join(app, "db/init.sql"), "utf8"), config: fs.readFileSync(path.join(app, "config/lab.example.json"), "utf8"),
}));
// 束ねた部品の一覧とライセンスの全文（build.py がページにする）。束ねた結果から作るので、部品が増えても漏れない
const parts = new Map();
for (const file of Object.keys(built.metafile.inputs)) {
  if (file.startsWith("(disabled)")) continue;   // 中身が空に置き換わった物（配っていない）
  const at = file.lastIndexOf("node_modules/");
  if (at < 0) continue;
  const name = file.slice(at + 13).split("/").slice(0, file[at + 13] === "@" ? 2 : 1).join("/"), dir = path.resolve(file.slice(0, at + 13), name);
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")), key = `${name}@${pkg.version}`;
  if (parts.has(key)) continue;
  let texts = fs.readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice|unlicense)/i.test(f)).map((f) => fs.readFileSync(path.join(dir, f), "utf8"));
  if (!texts.length) {   // README の「License」の節に全文がある部品（Copyright の行があるときだけ）
    const readme = fs.readdirSync(dir).find((f) => /^readme/i.test(f)), part = readme && /\n#+ *licen[cs]e[^\n]*\n([\s\S]+)$/i.exec(fs.readFileSync(path.join(dir, readme), "utf8"))?.[1];
    if (part && /copyright/i.test(part) && /permission is hereby granted/i.test(part)) texts = [part];
  }
  const repo = String(pkg.repository?.url || pkg.repository || pkg.homepage || "").replace(/^git\+/, "").replace(/^git:/, "https:").replace(/^git@github.com:|^ssh:\/\/(?:git@)?github.com\//, "https://github.com/").replace(/\.git$/, "");
  parts.set(key, { name, version: pkg.version, license: typeof pkg.license === "string" ? pkg.license : pkg.license?.type || pkg.licenses?.map((l) => l.type).join(" OR ") || "",
    source: /^https?:/.test(repo) ? repo : repo ? `https://github.com/${repo.replace(/^github:/, "")}` : `https://www.npmjs.com/package/${name}`, texts });
}
fs.writeFileSync(path.join(out, "licenses.json"), JSON.stringify([...parts.values()]));
console.log(`束ねた部品 ${parts.size} 個、全文が無い物：${[...parts].filter(([, p]) => !p.texts.length).map(([k]) => k).join("、") || "なし"}`);
console.log(`関数 ${functions.length} 個に印を入れた`);
