// 使わない・小さく済む部品の代わり
import createHash from "create-hash";
export { createHash };
export const timingSafeEqual = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
export const randomBytes = (n) => Buffer.from(crypto.getRandomValues(new Uint8Array(n)));
export const createHmac = () => { throw new Error("デモでは使えません"); };
// node-cron：予定を覚えるだけ。時計を進めたときに server.js が動かす
export const schedules = [];
export const schedule = (when, run) => { schedules.push({ when, run }); return { stop() {} }; };
export const isIP = () => 0;
export const isatty = () => false;
export const get = async () => { throw new Error("デモでは、外のサイトに問い合わせません"); };
export const gzipSync = (x) => x, gunzipSync = (x) => x, gzip = (x, done) => done(null, x), gunzip = (x, done) => done(null, x);
export const toDataURL = async () => { throw new Error("デモでは QR を作りません"); };
export default { createHash, timingSafeEqual, randomBytes, createHmac, schedule, isIP, isatty, get, gzipSync, gunzipSync, gzip, gunzip, toDataURL };
