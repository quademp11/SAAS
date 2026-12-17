import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
const raw = readFileSync(".tmpout.pdf","latin1");
const re = /(?<!end)stream\r?\n/g;
let m;
while ((m = re.exec(raw)) !== null) {
  const start = m.index + m[0].length;
  const end = raw.indexOf("endstream", start);
  if (end === -1) continue;
  let content = Buffer.from(raw.slice(start, end), "latin1");
  const ds = raw.lastIndexOf("<<", m.index);
  const dict = raw.slice(ds, m.index);
  if (dict.includes("/FlateDecode")) { try { content = inflateSync(content); } catch { continue; } }
  const text = content.toString("latin1");
  if (text.includes("<0028>")) {
    // find line with 0028
    const lines = text.split("\n");
    for (const ln of lines) {
      if (ln.includes("<0028>")) { console.log("LINE:", ln.trim()); break; }
    }
  }
}
