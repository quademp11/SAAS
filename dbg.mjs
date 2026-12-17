import { pdfDrawnText } from "./src/server/reports/reconciliation-c2.ts";
import { readFileSync } from "node:fs";
const bytes = readFileSync(".tmpout.pdf");
console.log(JSON.stringify(pdfDrawnText(bytes)));
