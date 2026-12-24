// node にはあってブラウザに無い、どこからでも使う名前
import { Buffer } from "buffer";
import process from "process/browser.js";
export { Buffer, process };
export const setImmediate = (f, ...args) => setTimeout(f, 0, ...args);
