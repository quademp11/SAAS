import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
const raw = readFileSync(".tmpout.pdf", "latin1");
const re = /stream\r?\n/g;
let m;
while ((m = re.exec(raw)) !== null) {
  const start = m.index + m[0].length;
  const end = raw.indexOf("endstream", start);
  if (end === -1) continue;
  let content = Buffer.from(raw.slice(start, end), "latin1");
  const dictStart = raw.lastIndexOf("<<", m.index);
  const dict = raw.slice(dictStart, m.index);
  if (dict.includes("/FlateDecode")) { try { content = inflateSync(content); } catch { continue; } }
  const text = content.toString("latin1");
  if (!text.includes("Tj")) continue;
  console.log("DICT:", dict.slice(-200));
  console.log("CONTENT:", text.slice(0, 800));
}
