// node の fs の代わり（memfs）。中には、本体の public/ と見本の設定だけを入れる。
module.exports = require("memfs").fs;
