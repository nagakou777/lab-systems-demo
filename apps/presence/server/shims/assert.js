// node の assert の代わり（memfs が使う所だけ）
module.exports = Object.assign((ok, msg) => { if (!ok) throw new Error(msg); }, { strictEqual(a, b, msg) { if (a !== b) throw new Error(msg); } });
