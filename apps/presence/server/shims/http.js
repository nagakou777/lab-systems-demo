// node の http の代わり。Express が使う形の「届いた物」「返事」と、外への送信（webhook）を取っておく所だけ。
import { Readable, Writable } from "readable-stream";
import { EventEmitter } from "events";
import { trace } from "../trace.js";

export class IncomingMessage extends Readable {
  constructor(method, url, headers, body) {
    super();
    Object.assign(this, { method, url, headers, httpVersion: "1.1", httpVersionMajor: 1, httpVersionMinor: 1, complete: true });
    this.socket = this.connection = Object.assign(new EventEmitter(), { remoteAddress: "127.0.0.1", readable: true, writable: true, encrypted: false });
    this._sent = body;
  }
  _read() { if (this._sent?.length) this.push(this._sent); this._sent = null; this.push(null); }
}
export class ServerResponse extends Writable {
  constructor(req, onHead, onChunk) {
    super();
    Object.assign(this, { req, statusCode: 200, headersSent: false, finished: false, _headers: {}, socket: req.socket, connection: req.socket, _onHead: onHead, _onChunk: onChunk });
  }
  setHeader(k, v) { this._headers[k.toLowerCase()] = v; return this; }
  getHeader(k) { return this._headers[k.toLowerCase()]; }
  getHeaders() { return { ...this._headers }; }
  getHeaderNames() { return Object.keys(this._headers); }
  hasHeader(k) { return k.toLowerCase() in this._headers; }
  removeHeader(k) { delete this._headers[k.toLowerCase()]; }
  writeHead(status, headers) { this.statusCode = status; for (const [k, v] of Object.entries(headers || {})) this.setHeader(k, v); this.flushHeaders(); return this; }
  get _header() { return this.headersSent ? "sent" : null; }
  flushHeaders() { if (!this.headersSent) { this.headersSent = true; this._onHead(this.statusCode, this._headers); } }
  _write(chunk, enc, done) { this.flushHeaders(); this._onChunk(typeof chunk === "string" ? Buffer.from(chunk, enc) : chunk); done(); }
  end(...args) { this.flushHeaders(); this.finished = true; return super.end(...args); }
}
export let handler = null;
export const createServer = (h) => { handler = h; return { listen(_port, ready) { queueMicrotask(ready); return this; }, close(done) { done?.(); }, on() { return this; } }; };
export const request = (options, onResponse) => {   // 送らずに中身を取っておく
  const chunks = [];
  return Object.assign(new EventEmitter(), {
    write: (c) => chunks.push(c),
    end() { trace.notice(JSON.parse(chunks.join(""))); queueMicrotask(() => onResponse?.({ statusCode: 200, resume() {}, on() {} })); },
  });
};
export const METHODS = ["GET", "HEAD", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"];
export const STATUS_CODES = { 200: "OK", 201: "Created", 204: "No Content", 301: "Moved Permanently", 302: "Found", 304: "Not Modified", 400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 409: "Conflict", 429: "Too Many Requests", 500: "Internal Server Error" };
export class Agent {}
export default { IncomingMessage, ServerResponse, createServer, request, METHODS, STATUS_CODES, Agent };
